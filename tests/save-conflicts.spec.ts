import { hashNavigate } from "./util";
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

type Options = {
    etag?: boolean; // Send an ETag
    weak?: boolean; // Make the ETag weak right after a change, like Apache
    modified?: boolean; // Send Last-Modified
    head?: number; // Status for HEAD, when it is refused
    ignoreIfMatch?: boolean; // Accept If-Match but don't check it
    refuse?: number; // Status for any conditional request
};

let servers: Server[] = [];

test.afterEach(() => {
    for (const server of servers) {
        server.closeAllConnections();
        server.close();
    }

    servers = [];
});

/** A small WebDAV server that keeps one wiki in memory. */
async function serve(options: Options = {}) {
    const wiki = {
        url: "",
        content: await (await fetch("http://localhost:5173/")).text(),
        version: 1,
        time: Date.parse("2026-01-01T00:00:00Z"),
        fresh: false, // Whether the ETag is weak for now
        puts: [] as string[], // Bodies of accepted requests
        requests: 0, // All PUT requests
        active: 0,
        mostActive: 0,
        failures: [] as number[], // Statuses for the next PUT requests
        beforePut: async () => {}, // Runs before If-Match is compared
        change(content: string) {
            wiki.content = content;
            wiki.version += 1;
            wiki.time += 60_000;
        }
    };
    const read = async (req: IncomingMessage) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        return Buffer.concat(chunks).toString();
    };
    const server = createServer(async (req, res) => {
        const status = (code: number) => res.writeHead(code).end();
        const etag = `"v${wiki.version}"`;

        if (req.method === "OPTIONS") {
            res.writeHead(200, { DAV: "1" }).end();
        } else if (req.method === "PUT") {
            const body = await read(req);
            const match = req.headers["if-match"];
            wiki.requests += 1;
            wiki.active += 1;
            wiki.mostActive = Math.max(wiki.mostActive, wiki.active);
            await wiki.beforePut();
            wiki.active -= 1;

            if (wiki.failures.length) return status(wiki.failures.shift()!);
            if (match && options.refuse) return status(options.refuse);
            if (
                match &&
                !options.ignoreIfMatch &&
                match !== `"v${wiki.version}"`
            )
                return status(412);

            wiki.change(body);
            wiki.fresh = true;
            wiki.puts.push(body);
            status(204);
        } else if (req.method === "HEAD" && options.head) {
            status(options.head);
        } else {
            if (options.etag)
                res.setHeader(
                    "ETag",
                    options.weak && wiki.fresh ? `W/${etag}` : etag
                );
            if (options.modified)
                res.setHeader(
                    "Last-Modified",
                    new Date(wiki.time).toUTCString()
                );
            res.setHeader("Content-Type", "text/html");
            res.end(req.method === "GET" ? wiki.content : undefined);
        }
    });
    servers.push(server);
    await new Promise<void>((resolve) =>
        server.listen(0, "localhost", resolve)
    );
    wiki.url = `http://localhost:${(server.address() as AddressInfo).port}/wiki.html`;
    return wiki;
}

/** Answer dialogs and keep track of their messages. */
function watchDialogs(page: Page, accept = false) {
    const state = { accept, messages: [] as string[] };
    page.on("dialog", async (dialog) => {
        state.messages.push(dialog.message());
        await (state.accept ? dialog.accept() : dialog.dismiss());
    });
    return state;
}

/** Load the wiki and wait until it knows which version it has. */
async function open(page: Page, url: string) {
    const checked = page
        .waitForResponse((res) => res.request().method() === "HEAD", {
            timeout: 2000
        })
        .catch(() => {});
    await page.goto(url);
    await expect(page.locator("body")).toHaveClass(/of-webdav-flag/);
    await checked;
}

const click = (page: Page, selector: string) =>
    page.evaluate((selector) => {
        // Don't wait for dialogs
        setTimeout(() =>
            document.querySelector<HTMLElement>(selector)!.click()
        );
    }, selector);

async function addPage(page: Page, id: string) {
    await hashNavigate(page, id);
    await expect(page.locator(".of-hash")).toHaveText(`#${id}`);
    await page.locator(".of-input").fill(`Text of ${id}`);
    await click(page, ".of-apply");
    await expect(page.locator(`article#${id}`)).toHaveText(`Text of ${id}`);
}

const hasFlag = (page: Page, flag: string) =>
    page.evaluate(
        (flag) => document.body.classList.contains(`of-${flag}-flag`),
        flag
    );

const changed = /changed somewhere else/;

test.describe("Uploading", () => {
    const kinds: Record<string, Options> = {
        "an ETag and If-Match": { etag: true, modified: true },
        "an ETag but no If-Match": { etag: true, ignoreIfMatch: true },
        "only Last-Modified": { modified: true },
        "refused conditions": { etag: true, refuse: 400 }
    };

    for (const [name, options] of Object.entries(kinds)) {
        test(`asks before replacing changes, with ${name}`, async ({
            page
        }) => {
            const wiki = await serve(options);
            await open(page, wiki.url);
            const dialogs = watchDialogs(page);
            wiki.change("theirs");
            await addPage(page, "mine");
            await click(page, ".of-put");
            await expect
                .poll(() => dialogs.messages)
                .toEqual([expect.stringMatching(changed)]);
            await sleep(200);
            expect(wiki.content).toBe("theirs");
            expect(wiki.requests).toBe(0);
            expect(await hasFlag(page, "dirty")).toBe(true);
            await expect(page.locator("article#mine")).toHaveCount(1);

            // Asks again when saving again, and then saves
            dialogs.accept = true;
            await click(page, ".of-put");
            await expect.poll(() => wiki.content).toContain("Text of mine");
            await expect.poll(() => hasFlag(page, "dirty")).toBe(false);
            expect(dialogs.messages).toHaveLength(2);

            // Nothing else changed it since
            await addPage(page, "more");
            await click(page, ".of-put");
            await expect.poll(() => wiki.content).toContain("Text of more");
            expect(dialogs.messages).toHaveLength(2);
        });
    }

    test("automatically asks once and stops when canceled", async ({
        page
    }) => {
        const wiki = await serve({ etag: true });
        await open(page, wiki.url);
        const dialogs = watchDialogs(page);
        await click(page, ".of-autoput");
        await expect.poll(() => wiki.puts.length).toBe(1);
        await addPage(page, "one");
        await expect.poll(() => wiki.content).toContain("Text of one");
        await expect.poll(() => hasFlag(page, "dirty")).toBe(false);
        expect(dialogs.messages).toEqual([]);
        wiki.change("theirs");
        await addPage(page, "two");
        await expect.poll(() => dialogs.messages.length).toBe(1);
        await addPage(page, "three");
        await addPage(page, "four");
        await sleep(200);
        expect(dialogs.messages).toHaveLength(1);
        expect(wiki.content).toBe("theirs");
        expect(await hasFlag(page, "autoput")).toBe(false);
        expect(await hasFlag(page, "dirty")).toBe(true);
    });

    test("asks when the wiki changes just before it is written", async ({
        page
    }) => {
        const wiki = await serve({ etag: true });
        await open(page, wiki.url);
        const dialogs = watchDialogs(page);
        wiki.beforePut = async () => wiki.change("theirs");
        await addPage(page, "mine");
        await click(page, ".of-put");
        await expect
            .poll(() => dialogs.messages)
            .toEqual([expect.stringMatching(changed)]);
        await sleep(200);
        expect(wiki.content).toBe("theirs");
    });

    test("asks when the page came from an old cached copy", async ({
        page
    }) => {
        const wiki = await serve({ etag: true, modified: true });
        await page.route(wiki.url, async (route) => {
            if (route.request().method() !== "GET") return route.continue();
            const response = await route.fetch();
            wiki.change("theirs");
            await route.fulfill({ response });
        });
        await open(page, wiki.url);
        const dialogs = watchDialogs(page);
        await click(page, ".of-put");
        await expect
            .poll(() => dialogs.messages)
            .toEqual([expect.stringMatching(changed)]);
        expect(wiki.content).toBe("theirs");
    });

    test("in a second tab does not replace the first tab's work", async ({
        context
    }) => {
        const wiki = await serve({ etag: true, modified: true });
        const [one, two] = [await context.newPage(), await context.newPage()];
        await open(one, wiki.url);
        await open(two, wiki.url);
        const dialogs = [watchDialogs(one), watchDialogs(two)];
        await addPage(one, "first");
        await click(one, ".of-put");
        await expect.poll(() => wiki.content).toContain("Text of first");
        await addPage(two, "second");
        await click(two, ".of-put");
        await expect.poll(() => dialogs[1].messages.length).toBe(1);
        await sleep(200);
        expect(dialogs[1].messages[0]).toMatch(changed);
        expect(wiki.content).toContain("Text of first");
        expect(wiki.content).not.toContain("Text of second");
        expect(dialogs[0].messages).toEqual([]);
    });

    // Servers that don't tell what changed must keep working
    const simple: Record<string, Options> = {
        "no ETag or Last-Modified": {},
        "no HEAD": { etag: true, modified: true, head: 405 },
        "a broken HEAD": { etag: true, head: 500 },
        "refused conditions": { etag: true, refuse: 501 },
        "conditions that never match": { etag: true, refuse: 412 },
        "ETags that start out weak": { etag: true, weak: true }
    };

    for (const [name, options] of Object.entries(simple)) {
        test(`works without asking, with ${name}`, async ({ page }) => {
            const wiki = await serve(options);
            await open(page, wiki.url);
            const dialogs = watchDialogs(page);

            for (const id of ["one", "two", "three"]) {
                await addPage(page, id);
                await click(page, ".of-put");
                await expect
                    .poll(() => wiki.content)
                    .toContain(`Text of ${id}`);
                await expect.poll(() => hasFlag(page, "dirty")).toBe(false);
                wiki.fresh = false;
            }

            expect(wiki.puts).toHaveLength(3);
            expect(dialogs.messages).toEqual([]);
        });
    }

    test("runs one at a time and ends with the newest content", async ({
        page
    }) => {
        const wiki = await serve({ etag: true });
        // Hold the first upload, so any overlapping ones finish before it
        let release = () => {};
        const held = new Promise<void>((resolve) => (release = resolve));
        wiki.beforePut = async () => {
            if (wiki.requests === 1) await held;
        };
        await open(page, wiki.url);
        const dialogs = watchDialogs(page);
        await click(page, ".of-autoput");
        await expect.poll(() => wiki.requests).toBe(1);
        await addPage(page, "one");
        await addPage(page, "two");
        await sleep(300);
        release();
        await expect.poll(() => hasFlag(page, "dirty")).toBe(false);
        await expect.poll(() => wiki.active).toBe(0);
        await sleep(200);
        expect(wiki.content).toContain("Text of one");
        expect(wiki.content).toContain("Text of two");
        expect(wiki.mostActive).toBe(1);
        // The second covers both pages
        expect(wiki.puts).toHaveLength(2);
        expect(dialogs.messages).toEqual([]);
    });

    test("turning automatic uploads off uploads nothing more", async ({
        page
    }) => {
        const wiki = await serve();
        await open(page, wiki.url);
        const dialogs = watchDialogs(page);
        await click(page, ".of-autoput");
        await expect.poll(() => wiki.requests).toBe(1);
        await expect.poll(() => hasFlag(page, "saved")).toBe(true);
        await click(page, ".of-autoput");
        await page.waitForTimeout(300);
        expect(wiki.requests).toBe(1);
        expect(await hasFlag(page, "autoput")).toBe(false);
        expect(await hasFlag(page, "dirty")).toBe(false);

        // Later changes stay here and are shown as unsaved
        await addPage(page, "one");
        await page.waitForTimeout(300);
        expect(wiki.requests).toBe(1);
        expect(await hasFlag(page, "dirty")).toBe(true);

        // Turning it on again uploads them
        await click(page, ".of-autoput");
        await expect.poll(() => wiki.content).toContain("Text of one");
        await expect.poll(() => hasFlag(page, "dirty")).toBe(false);
        expect(dialogs.messages).toEqual([]);
    });

    test("turning automatic uploads off drops a waiting upload", async ({
        page
    }) => {
        const wiki = await serve();
        let release = () => {};
        const held = new Promise<void>((resolve) => (release = resolve));
        wiki.beforePut = () => held;
        await open(page, wiki.url);
        await click(page, ".of-autoput");
        await expect.poll(() => wiki.requests).toBe(1);
        await addPage(page, "one"); // Waits for the first upload
        await click(page, ".of-autoput");
        release();
        await expect.poll(() => wiki.puts.length).toBe(1);
        await expect.poll(() => hasFlag(page, "saved")).toBe(true);
        await page.waitForTimeout(300);
        expect(wiki.requests).toBe(1);
        expect(wiki.content).not.toContain("Text of one");
        expect(await hasFlag(page, "dirty")).toBe(true);
    });

    for (const pressUpload of [false, true]) {
        test(`turning automatic uploads off during the check ${pressUpload ? "keeps a requested upload" : "stops the upload"}`, async ({
            page
        }) => {
            const wiki = await serve();
            await open(page, wiki.url);
            let checks = 0;
            let release = () => {};
            const held = new Promise<void>((resolve) => (release = resolve));
            await page.route("**/*", async (route) => {
                if (route.request().method() === "HEAD") {
                    checks += 1;
                    await held;
                }
                await route.continue();
            });
            await addPage(page, "one");
            await click(page, ".of-autoput");
            await expect.poll(() => checks).toBe(1);
            // Waits for the first one
            if (pressUpload) await click(page, ".of-put");
            await click(page, ".of-autoput");
            release();

            if (pressUpload) {
                await expect.poll(() => wiki.content).toContain("Text of one");
                await expect.poll(() => hasFlag(page, "dirty")).toBe(false);
            }

            await page.waitForTimeout(300);
            expect(wiki.requests).toBe(pressUpload ? 1 : 0);
            expect(await hasFlag(page, "dirty")).toBe(!pressUpload);
            expect(await hasFlag(page, "autoput")).toBe(false);
        });
    }

    for (const [name, refuse] of [
        ["a finished", false],
        ["a refused", true]
    ] as const) {
        test(`${name} upload does not count as asking for the next one`, async ({
            page
        }) => {
            const wiki = await serve({ etag: true });
            await open(page, wiki.url);
            const dialogs = watchDialogs(page);
            let checks = 0;
            let release = () => {};
            let held = Promise.resolve();
            const hold = () => {
                checks = 0;
                held = new Promise<void>((resolve) => (release = resolve));
            };
            await page.route("**/*", async (route) => {
                if (route.request().method() === "HEAD") {
                    checks += 1;
                    await held;
                }
                await route.continue();
            });

            if (refuse) {
                // Press Upload while an automatic one asks about changes
                wiki.change("changed elsewhere");
                dialogs.accept = false;
                hold();
                await click(page, ".of-autoput");
                await expect.poll(() => checks).toBe(1);
                await click(page, ".of-put");
                release();
                await expect.poll(() => dialogs.messages.length).toBe(1);
                await expect.poll(() => hasFlag(page, "autoput")).toBe(false);
                dialogs.accept = true;
            } else {
                await click(page, ".of-put");
                await expect.poll(() => hasFlag(page, "saved")).toBe(true);
            }

            const before = wiki.requests;
            await addPage(page, "one");
            hold();
            await click(page, ".of-autoput");
            await expect.poll(() => checks).toBe(1);
            await click(page, ".of-autoput");
            release();
            await page.waitForTimeout(500);
            expect(wiki.requests).toBe(before);
            expect(await hasFlag(page, "dirty")).toBe(true);
        });
    }

    test("continues with waiting changes after a failure", async ({ page }) => {
        const wiki = await serve();
        let release = () => {};
        const held = new Promise<void>((resolve) => (release = resolve));
        wiki.beforePut = () => held;
        wiki.failures = [507];
        await open(page, wiki.url);
        const dialogs = watchDialogs(page);
        await click(page, ".of-autoput");
        await expect.poll(() => wiki.requests).toBe(1);
        await addPage(page, "one");
        release();
        await expect.poll(() => wiki.content).toContain("Text of one");
        await expect.poll(() => hasFlag(page, "dirty")).toBe(false);
        expect(dialogs.messages).toEqual([]);
        expect(await hasFlag(page, "autoput")).toBe(true);

        // Without anything waiting, a failure is reported and stops uploads
        wiki.failures = [507];
        await addPage(page, "two");
        await expect
            .poll(() => dialogs.messages)
            .toEqual([expect.stringMatching(/PUT failed/)]);
        expect(await hasFlag(page, "autoput")).toBe(false);
        expect(await hasFlag(page, "dirty")).toBe(true);

        // Saving again still works
        await click(page, ".of-put");
        await expect.poll(() => wiki.content).toContain("Text of two");
        await expect.poll(() => hasFlag(page, "dirty")).toBe(false);
    });
});

/**
 * Stand in for the file picker, which can't be automated. Like the real one,
 * it empties the file. Tabs in the same context share the file.
 */
async function fakeFile(context: BrowserContext) {
    const file = {
        content: "old",
        writes: [] as string[],
        active: 0,
        mostActive: 0,
        aborts: 0,
        delays: [] as number[],
        failures: 0
    };
    await context.exposeFunction(
        "fakeFile",
        async (action: string, data: string) => {
            if (action === "pick") {
                file.content = "";
            } else if (action === "open") {
                file.active += 1;
                file.mostActive = Math.max(file.mostActive, file.active);
            } else if (action === "abort") {
                file.active -= 1;
                file.aborts += 1;
            } else if (action === "close") {
                await sleep(file.delays.shift() ?? 0);
                file.active -= 1;

                if (file.failures) {
                    file.failures -= 1;
                    return "fail";
                }

                file.content = data;
                file.writes.push(data);
            }

            return file.content;
        }
    );
    await context.addInitScript(() => {
        const call = (window as any).fakeFile;
        (window as any).showSaveFilePicker = async () => {
            await call("pick");
            return {
                getFile: async () => new Blob([await call("read")]),
                createWritable: async () => {
                    let data = "";
                    await call("open");
                    return {
                        write: async (part: any) => {
                            data += await new Blob([part]).text();
                        },
                        abort: () => call("abort"),
                        close: async () => {
                            if ((await call("close", data)) === "fail")
                                throw new Error("Disk full");
                        }
                    };
                }
            };
        };
    });
    return file;
}

test.describe("Autosaving to a file", () => {
    test("asks once before replacing changes", async ({ page, context }) => {
        const file = await fakeFile(context);
        await page.goto("http://localhost:5173/");
        const dialogs = watchDialogs(page);
        await click(page, ".of-autosave");
        await expect.poll(() => file.writes.length).toBe(1);
        // Lone surrogates can't be stored as they are
        await page.evaluate(() => {
            document.querySelector("article")!.append("\ud800");
        });
        await addPage(page, "one");
        await expect.poll(() => file.content).toContain("Text of one");
        await addPage(page, "two");
        await expect.poll(() => file.content).toContain("Text of two");
        await expect.poll(() => hasFlag(page, "dirty")).toBe(false);
        expect(dialogs.messages).toEqual([]);

        file.content = "theirs";
        dialogs.accept = true;
        await addPage(page, "three");
        await expect.poll(() => file.content).toContain("Text of three");
        expect(dialogs.messages).toEqual([expect.stringMatching(changed)]);
        await addPage(page, "four");
        await expect.poll(() => file.content).toContain("Text of four");
        await expect.poll(() => hasFlag(page, "dirty")).toBe(false);
        expect(dialogs.messages).toHaveLength(1);

        file.content = "theirs again";
        dialogs.accept = false;
        await addPage(page, "five");
        await expect.poll(() => file.aborts).toBe(1);
        await addPage(page, "six");
        await sleep(200);
        expect(dialogs.messages).toHaveLength(2);
        expect(file.content).toBe("theirs again");
        expect(await hasFlag(page, "autosave")).toBe(false);
        expect(await hasFlag(page, "dirty")).toBe(true);
        await expect(page.locator("article#five")).toHaveCount(1);
    });

    test("from two tabs does not drop either one's work", async ({
        context
    }) => {
        const file = await fakeFile(context);
        const [one, two] = [await context.newPage(), await context.newPage()];
        const dialogs = [];

        for (const page of [one, two]) {
            await page.goto("http://localhost:5173/");
            dialogs.push(watchDialogs(page));
            await click(page, ".of-autosave");
            await expect.poll(() => hasFlag(page, "saved")).toBe(true);
        }

        await addPage(two, "second");
        await expect.poll(() => file.content).toContain("Text of second");
        await addPage(one, "first");
        await expect.poll(() => dialogs[0].messages.length).toBe(1);
        await sleep(200);
        expect(file.content).toContain("Text of second");
        expect(file.content).not.toContain("Text of first");
        expect(dialogs[1].messages).toEqual([]);
    });

    test("runs one at a time and ends with the newest content", async ({
        page,
        context
    }) => {
        const file = await fakeFile(context);
        file.delays = [600, 400, 200];
        await page.goto("http://localhost:5173/");
        const dialogs = watchDialogs(page);
        await click(page, ".of-autosave");
        await expect.poll(() => file.active).toBe(1);
        await addPage(page, "one");
        await addPage(page, "two");
        await expect.poll(() => hasFlag(page, "dirty")).toBe(false);
        await expect.poll(() => file.active).toBe(0);
        expect(file.content).toContain("Text of one");
        expect(file.content).toContain("Text of two");
        expect(file.mostActive).toBe(1);
        expect(dialogs.messages).toEqual([]);
    });

    test("continues with waiting changes after a failure", async ({
        page,
        context
    }) => {
        const file = await fakeFile(context);
        file.delays = [600];
        file.failures = 1;
        await page.goto("http://localhost:5173/");
        const dialogs = watchDialogs(page);
        await click(page, ".of-autosave");
        await expect.poll(() => file.active).toBe(1);
        await addPage(page, "one");
        await expect.poll(() => file.content).toContain("Text of one");
        await expect.poll(() => hasFlag(page, "dirty")).toBe(false);
        expect(dialogs.messages).toEqual([]);

        file.failures = 1;
        await addPage(page, "two");
        await expect
            .poll(() => dialogs.messages)
            .toEqual([expect.stringMatching(/Autosave failed/)]);
        expect(await hasFlag(page, "dirty")).toBe(true);
        expect(await hasFlag(page, "autosave")).toBe(false);
        expect(file.content).not.toContain("Text of two");
    });

    test("turned off while waiting does not save again", async ({
        page,
        context
    }) => {
        const file = await fakeFile(context);
        file.delays = [600];
        await page.goto("http://localhost:5173/");
        await click(page, ".of-autosave");
        await expect.poll(() => file.active).toBe(1);
        await addPage(page, "one");
        await click(page, ".of-autosave");
        await expect.poll(() => file.writes.length).toBe(1);
        await sleep(200);
        expect(file.writes).toHaveLength(1);
        expect(await hasFlag(page, "dirty")).toBe(true);
    });

    // Real file handles, though not from a real file picker
    test("works with the browser's own files", async ({
        page,
        browserName
    }) => {
        test.skip(browserName !== "chromium", "Only Chromium has autosave");
        await page.goto("http://localhost:5173/");
        await page.evaluate(() => {
            window.showSaveFilePicker = async () =>
                (await navigator.storage.getDirectory()).getFileHandle(
                    "wiki.html",
                    { create: true }
                );
        });
        const file = (content?: string) =>
            page.evaluate(async (content) => {
                const root = await navigator.storage.getDirectory();
                const handle = await root.getFileHandle("wiki.html");

                if (content) {
                    const writable = await handle.createWritable();
                    await writable.write(content);
                    await writable.close();
                }

                return (await handle.getFile()).text();
            }, content);
        const dialogs = watchDialogs(page);
        await click(page, ".of-autosave");
        await expect.poll(() => hasFlag(page, "saved")).toBe(true);
        await addPage(page, "one");
        await expect.poll(() => file()).toContain("Text of one");
        expect(dialogs.messages).toEqual([]);
        await file("theirs");
        await addPage(page, "two");
        await expect
            .poll(() => dialogs.messages)
            .toEqual([expect.stringMatching(changed)]);
        await sleep(200);
        expect(await file()).toBe("theirs");
    });
});
