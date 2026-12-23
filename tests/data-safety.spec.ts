import { goto, hashNavigate, openSidebar, openSidebarSection } from "./util";
import { test, expect, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function newPage(page: Page, id: string, markdown: string) {
    await hashNavigate(page, id);
    await expect(page.locator(".of-hash")).toHaveText(`#${id}`);
    await page.locator(".of-input").fill(markdown);
    await page.click(".of-apply");
    await expect(page.locator("body")).not.toHaveClass(/of-edit-flag/);
}

function isDirty(page: Page) {
    return page.evaluate(() =>
        document.body.classList.contains("of-dirty-flag")
    );
}

async function chooseFile(page: Page, button: string, file: any) {
    await openSidebar(page);
    await openSidebarSection(page, button);
    const chooser = page.waitForEvent("filechooser");
    await page.click(button);
    await (await chooser).setFiles(file);
}

async function savedWiki(page: Page) {
    const downloading = page.waitForEvent("download");
    await page.keyboard.press("Control+s");
    return readFile((await (await downloading).path())!, "utf-8");
}

test("Awkward content survives saving and loading", async ({ page }) => {
    const text =
        "</script></textarea><!-- ]]> --></body></html> &lt; \u{1F600} \u202E x\u0301";
    const markdown = `# Odd ${text}\n\n\`\`\`\n${text}a\u2028b\n  </body>\n\`\`\`\n\n<raw-html><script type="text/plain">\n  </body>\n</script></raw-html>\n\nEnd`;
    await goto(page);
    await newPage(page, "odd", markdown);
    const first = await savedWiki(page);
    await page.route("**/saved", (route) =>
        route.fulfill({ body: first, contentType: "text/html" })
    );
    await page.goto("http://localhost:5173/saved#odd");
    await page.click(".of-edit");
    await expect(page.locator(".of-input")).toHaveValue(markdown);
    await page.click(".of-cancel");
    expect(await savedWiki(page)).toBe(first);
});

test("Following a link while editing asks before dropping the draft", async ({
    page
}) => {
    await goto(page);
    await page.click(".of-edit");
    await page.locator(".of-input").fill("draft");
    const messages: string[] = [];
    let accept = false;
    page.on("dialog", (dialog) => {
        messages.push(dialog.message());
        return accept ? dialog.accept() : dialog.dismiss();
    });
    await hashNavigate(page, "overview");
    await expect.poll(() => messages).toEqual(["Discard changes?"]);
    await expect(page.locator(".of-input")).toBeVisible();
    await expect(page.locator(".of-input")).toHaveValue("draft");
    await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
    accept = true;
    await hashNavigate(page, "overview");
    await expect(page.locator(".of-input")).toBeHidden();
    expect(messages).toHaveLength(2);
});

test("Leaving with unsaved changes warns", async ({ page }) => {
    await goto(page);
    await newPage(page, "unsaved", "text");
    const dialog = page.waitForEvent("dialog", { timeout: 5000 });
    await page.close({ runBeforeUnload: true });
    expect((await dialog).type()).toBe("beforeunload");
    await (await dialog).dismiss();
});

test("Changes made during an upload stay marked as unsaved", async ({
    page
}) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/*", async (route) => {
        if (route.request().method() !== "PUT") return route.continue();
        await held;
        await route.fulfill({ status: 200, body: "OK" });
    });
    await goto(page);
    await newPage(page, "one", "1");
    const put = page.waitForRequest((request) => request.method() === "PUT");
    await page.evaluate(() =>
        document.querySelector<HTMLElement>(".of-put")!.click()
    );
    await put;
    await newPage(page, "two", "2");
    release();
    await expect(page.locator("body")).toHaveClass(/of-saved-flag/);
    expect(await isDirty(page)).toBe(true);
});

test("A failed upload keeps changes marked as unsaved", async ({ page }) => {
    await page.route("**/*", (route) =>
        route.request().method() === "PUT"
            ? route.fulfill({ status: 507, body: "full" })
            : route.continue()
    );
    await goto(page);
    await newPage(page, "one", "1");
    const dialog = page.waitForEvent("dialog");
    await page.evaluate(() =>
        setTimeout(() =>
            document.querySelector<HTMLElement>(".of-put")!.click()
        )
    );
    await (await dialog).accept();
    expect(await isDirty(page)).toBe(true);
});

test("Importing over the current page edits the imported copy", async ({
    page
}) => {
    await goto(page);
    await chooseFile(page, ".of-import", {
        name: "wiki.html",
        mimeType: "text/html",
        buffer: Buffer.from(
            '<title>New</title><article class="index"><p>Imported</p></article>'
        )
    });
    await expect(page.locator("article.index")).toHaveText("Imported");
    await page.click(".of-edit");
    await expect(page.locator(".of-input")).toHaveValue("Imported");
    await page.locator(".of-input").fill("Changed");
    await page.click(".of-apply");
    await expect(page.locator("article.index")).toHaveText("Changed");
});

test("Emptying the index page does not remove it", async ({ page }) => {
    await goto(page);
    await page.click(".of-edit");
    await page.locator(".of-input").fill("");
    await page.click(".of-apply");
    await expect(page.locator("article.index")).toHaveCount(1);
    await page.click(".of-edit");
    await page.locator(".of-input").fill("Back");
    await page.click(".of-apply");
    await expect(page.locator("article.index")).toHaveText("Back");
});

test("Changing a page ID keeps the draft being edited", async ({ page }) => {
    await goto(page, "overview");
    await page.click(".of-edit");
    await page.locator(".of-input").fill("draft");
    page.on("dialog", (dialog) => dialog.accept("renamed"));
    await page.evaluate(() =>
        document.querySelector<HTMLElement>(".of-change-id")!.click()
    );
    await expect(page).toHaveURL(/#renamed$/);
    await expect(page.locator(".of-input")).toHaveValue("draft");
    await page.click(".of-apply");
    await expect(page.locator("article#renamed")).toHaveText("draft");
});

test("Uploading files with spaces or without an extension", async ({
    page
}) => {
    await goto(page);
    const file = (name: string) => ({
        name,
        mimeType: "text/plain",
        buffer: Buffer.from("x")
    });
    await chooseFile(page, ".of-upload", file("My notes (1).txt"));
    const article = page.locator('article[id="My notes (1).txt"]');
    await expect(article).toBeVisible();
    await expect(page.locator(".of-input")).toBeHidden();
    await page.click(".of-edit");
    await expect(page.locator(".of-input")).toHaveValue(/My notes/);
    await page.click(".of-cancel");
    await expect(
        page.locator(".of-index a", { hasText: "(1)" })
    ).toHaveAttribute("href", "#My notes (1).txt");
    await chooseFile(page, ".of-upload", file("README"));
    await expect(page.locator("article#README")).toHaveCount(1);
    await chooseFile(page, ".of-upload", file("README"));
    await expect(page.locator("article#README-1")).toHaveCount(1);
});

test("Uploaded file names are shown as text", async ({ page }) => {
    await goto(page);
    const name = "a](javascript:1)[b](javascript:2).txt";
    await chooseFile(page, ".of-upload", {
        name,
        mimeType: "text/plain",
        buffer: Buffer.from("x")
    });
    const link = page.locator("article:target a");
    await expect(link).toHaveCount(1);
    await expect(link).toHaveText(name);
    await expect(link).toHaveAttribute("href", /^data:text\/plain/);
});

test("Uploading a large file does not hang", async ({ page }) => {
    await goto(page);
    await chooseFile(page, ".of-upload", {
        name: "large.bin",
        mimeType: "application/octet-stream",
        buffer: Buffer.alloc(3e6)
    });
    await expect(page.locator('article[id="large.bin"]')).toBeVisible({
        timeout: 15000
    });
});

test("An invalid transclusion selector does not stop saving", async ({
    page
}) => {
    await goto(page);
    await newPage(
        page,
        "bad",
        '<raw-html data-of-transclude="#2026-notes"></raw-html>'
    );
    expect(await isDirty(page)).toBe(true);
    await expect(page.locator('.of-index a[href="#bad"]')).toHaveCount(1);
});

test("Recursive transclusion does not grow", async ({ page }) => {
    const include = (id: string) =>
        `${id}\n\n<raw-html data-of-transclude="${id}"></raw-html>`;
    await goto(page);
    await newPage(page, "self", include("#self"));
    await newPage(page, "aa", include("#bb"));
    await newPage(page, "bb", include("#aa"));
    await newPage(page, "cc", include("#aa"));
    const sizes = () =>
        page.evaluate(() =>
            ["self", "aa", "bb", "cc"].map(
                (id) => document.getElementById(id)!.innerHTML.length
            )
        );
    await newPage(page, "other1", "x");
    const before = await sizes();
    await newPage(page, "other2", "x");
    await newPage(page, "other3", "x");
    expect(await sizes()).toEqual(before);
    await expect(page.locator("article#cc")).toContainText("bb");
});

test("Page titles are shown as text in the sidebar", async ({ page }) => {
    const title = "<img src=x onerror=window.hacked=1> [z](javascript:1)";
    await goto(page);
    await newPage(
        page,
        "titled",
        `# ${title.replace("[z]", "`[z]")}\`\n\n[[gone]]`
    );
    for (const list of [".of-broken", ".of-index"]) {
        await expect(page.locator(`${list} a[href="#titled"]`)).toHaveText(
            title
        );
        await expect(page.locator(`${list} img`)).toHaveCount(0);
    }
    expect(await page.evaluate(() => (window as any).hacked)).toBeUndefined();
});

test.describe("Pasted HTML", () => {
    const paste = async (page: Page, html: string) => {
        await goto(page, "pasted");
        await page.locator(".of-input").fill("");
        await page.evaluate((html) => {
            const event = new Event("paste", {
                bubbles: true,
                cancelable: true
            });
            Object.defineProperty(event, "clipboardData", {
                value: {
                    getData: (type: string) =>
                        type === "text/html" ? html : ""
                }
            });
            const input = document.querySelector<HTMLElement>(".of-input")!;
            input.focus();
            input.dispatchEvent(event);
        }, html);
        return page.locator(".of-input").inputValue();
    };

    test("can't run code", async ({ page }) => {
        const attack = "<img src=x onerror=window.hacked=1>";
        const markdown = await paste(
            page,
            `${attack}<p>Hi <a href=" java\nscript:window.hacked=1">link</a></p>
<x-y onclick="window.hacked=1">inside${attack}</x-y>
<img src="y" alt="\n\n<raw-html>${attack.replace(/>/g, "&gt;")}</raw-html>\n\n">
<svg onload="window.hacked=1"><script>window.hacked=1</script></svg>`
        );
        expect(markdown).not.toContain("<x-y");
        expect(markdown).not.toContain("](java");
        expect(markdown).not.toMatch(/^</m);
        await page.click(".of-apply");
        await page.waitForTimeout(300);
        await expect(
            page.locator("article#pasted :is([onerror], [onclick], script)")
        ).toHaveCount(0);
        expect(
            await page.evaluate(() => (window as any).hacked)
        ).toBeUndefined();
    });

    // Checks the rendered page, which must only have what the source showed
    const applied = async (page: Page, html: string) => {
        await paste(page, html);
        await page.click(".of-apply");
        const article = page.locator("article#pasted");
        const problems = await article.evaluate((el) =>
            [...el.querySelectorAll("*")]
                .filter(
                    (node) =>
                        /-|script|iframe/i.test(node.tagName) ||
                        [...node.attributes].some(
                            (attr) =>
                                /^on/.test(attr.name) ||
                                /^\s*(javascript|data:text\/html)/i.test(
                                    attr.value
                                )
                        )
                )
                .map((node) => node.outerHTML)
        );
        expect(problems).toEqual([]);

        return article;
    };
    const tag = '<x-a onclick="hacked=1"><img src=x onerror=hacked=1></x-a>';
    const escaped = tag.replace(/</g, "&lt;");
    const link = "[z](javascript:hacked=1)";

    for (const [name, html, selector, text] of [
        ["a paragraph", `<p>${escaped}</p>`, "p", tag],
        ["no element", escaped, "p", tag],
        [
            "split elements",
            `<p>&lt;<b></b><i>${escaped.slice(4)}</i></p>`,
            "p",
            tag
        ],
        ["preformatted text", `<pre>${escaped}</pre>`, "pre", `${tag}\n`],
        ["inline code", `<p><code>${escaped}</code></p>`, "code", tag],
        [
            "code with backticks",
            `<code>a \`\` ${escaped}</code>`,
            "code",
            `a \`\` ${tag}`
        ],
        [
            "a table cell",
            `<table><tr><th>a</th></tr><tr><td>${escaped}</td></tr></table>`,
            "td",
            tag
        ],
        ["a list item", `<ul><li>${escaped}</li></ul>`, "li", tag],
        ["a quote", `<blockquote>${escaped}</blockquote>`, "blockquote p", tag],
        ["text like a quote", `<p>&gt; ${escaped}</p>`, "blockquote p", tag],
        ["after a list marker", `<p>- a<br>${escaped}</p>`, "p", tag],
        ["a heading", `<h1>${escaped}</h1>`, "h1", tag],
        ["link text", `<a href="y">${escaped}</a>`, "a", tag],
        [
            "link text with a link",
            `<a href="y">a](javascript:1) ${link}</a>`,
            "a",
            `a](javascript:1) ${link}`
        ],
        [
            "Markdown links",
            `<p>${link} <b>${link}</b></p>`,
            "p",
            `${link} ${link}`
        ],
        [
            "escaped Markdown",
            `<p>\\${escaped} \\\\${link} \\\``,
            "p",
            `\\${tag} \\\\${link} \\\``
        ],
        [
            "a fence in code",
            `<pre>a\n\`\`\`\n\n${escaped}\n\`\`\`\`\n</pre>`,
            "pre",
            `a\n\`\`\`\n\n${tag}\n\`\`\`\`\n`
        ],
        [
            "code after text",
            `a \`<b><pre>${escaped}</pre></b>`,
            "pre",
            `${tag}\n`
        ],
        [
            "code in a list item",
            `<ol><li>a<ul><li>b<pre>\n\n${escaped}\n  c</pre></li></ul></li></ol>`,
            "pre",
            `\n${tag}\n  c\n`
        ],
        [
            "a fence in text",
            `<p>\`\`\`</p><pre>${escaped}</pre>`,
            "pre",
            `${tag}\n`
        ]
    ]) {
        test(`keeps escaped markup as text in ${name}`, async ({ page }) => {
            const article = await applied(page, html);
            const target = article.locator(selector).first();
            expect(await target.textContent()).toBe(text);
            // It must also stay as text when edited again
            const before = await article.innerHTML();
            await page.click(".of-edit");
            await page.click(".of-apply");
            expect(await article.innerHTML()).toBe(before);
        });
    }

    test("keeps markup in attributes from escaping", async ({ page }) => {
        const attr = `a](y) ${link} \n\n${escaped.replace(/"/g, "&quot;")}`;
        await applied(
            page,
            `<img alt="${attr}" src="${attr}"><a href="${attr}">b</a>
<a href="data:text/html,x">c</a><pre><code class="language-\`\`\`">x</code></pre>
<svg><title>${attr.replace(/&quot;/g, '"')}</title><image href="${attr}"/></svg>`
        );
    });

    test("checks addresses after cleaning them", async ({ page }) => {
        const article = await applied(
            page,
            `<a href="&#1;java&#10;script:hacked=1">a</a> <a href="\u00a0javascript:hacked=1">b</a>
<a href="vbscript:x">c</a> <a href="file:///x">d</a> <a href="data:image/svg+xml,x">e</a>
<a href=" https://x.example/a b ">f</a> <a href="tel:1">g</a> <a href="h">h</a> <a href="#i">i</a>`
        );
        expect(
            await article
                .locator("a")
                .evaluateAll((links) =>
                    links.map((a) => a.getAttribute("href"))
                )
        ).toEqual(["https://x.example/a%20b", "tel:1", "h", "#i"]);
    });

    test("cleans HTML titles inside of SVG", async ({ page }) => {
        const markdown = await paste(
            page,
            `<svg><foreignObject><title>a](x) ${link}\n\n${escaped}</title></foreignObject><image href="b.png"/></svg>`
        );
        expect(markdown).toBe(
            '![a (x) z (javascript:hacked=1) x-a onclick="hacked=1" img src=x onerror=hacked=1 /x-a](b.png)'
        );
    });

    test("backticks in attributes do not make code", async ({ page }) => {
        const article = await applied(
            page,
            "<img alt='a`b' src='c`d'> <a href='e`f'>g</a> <code>[h](javascript:1)</code> <svg><title>i`j</title><image href='k`l'/></svg> <code>m</code>"
        );
        await expect(article.locator("code")).toHaveText([
            "[h](javascript:1)",
            "m"
        ]);
        await expect(article.locator("img")).toHaveCount(2);
        await expect(article.locator("a")).toHaveAttribute("href", "e%60f");
    });

    test("pipes in table cells do not split them", async ({ page }) => {
        const article = await applied(
            page,
            "<table><tr><th>a</th><th>b</th></tr><tr><td><code>x | [y](javascript:1) | ]]</code></td><td>c | d \\| <code>`|</code></td></tr></table>"
        );
        await expect(article.locator("td")).toHaveText([
            "x | [y](javascript:1) | ]]",
            "c | d \\| `|"
        ]);
        await expect(article.locator("td a")).toHaveCount(0);
        const before = await article.innerHTML();
        await page.click(".of-edit");
        await page.click(".of-apply");
        expect(await article.innerHTML()).toBe(before);
    });

    test("falls back to text when what surrounds it is unsafe", async ({
        page
    }) => {
        await goto(page, "pasted");
        for (const [before, html] of [
            ["<", "x-a onclick=1>b&lt;/x-a>"],
            ["```\n", "<pre>c</pre><p>&lt;x-a onclick=1>&lt;/x-a></p>"],
            ["text", "<pre>a\n\n&lt;x-a onclick=1>&lt;/x-a></pre>"],
            ["[x](java", "script:1)"]
        ]) {
            const input = page.locator(".of-input");
            await input.fill(before);
            await input.evaluate((el: HTMLTextAreaElement, html) => {
                el.setSelectionRange(el.value.length, el.value.length);
                const event = new Event("paste", { cancelable: true });
                Object.assign(event, {
                    clipboardData: {
                        getData: (type: string) =>
                            type === "text/html" ? html : ""
                    }
                });
                el.dispatchEvent(event);
            }, html);
            await page.click(".of-apply");
            await expect(
                page.locator("#pasted :is(x-a, [onclick], [href^=javascript])")
            ).toHaveCount(0);
            await page.click(".of-edit");
        }
    });

    test("stays inert with random combinations", async ({ page }) => {
        test.slow();
        await goto(page, "pasted");
        const problems = await page.evaluate(
            async (pieces) => {
                let seed = 42;
                const random = (max: number) =>
                    (seed = (seed * 48271) % 2147483647) % max;
                const input =
                    document.querySelector<HTMLTextAreaElement>(".of-input")!;
                const click = (selector: string) =>
                    document.querySelector<HTMLElement>(selector)!.click();
                const tags =
                    "p,p,div,span,b,i,u,code,pre,li,ul,td,tr,table,h2,blockquote,a href='y',svg,foreignObject,title,math,mtext,x-y".split(
                        ","
                    );
                const build = (depth: number): string => {
                    let html = "";
                    for (let i = random(4) + 1; i; i -= 1) {
                        const tag = tags[random(tags.length)];
                        html +=
                            depth && random(2)
                                ? `<${tag}>${build(depth - 1)}</${tag.split(" ")[0]}>`
                                : pieces[random(pieces.length)];
                    }
                    return html;
                };
                // Written separately from the check in the wiki
                const elements =
                    "a,b,blockquote,br,code,h1,h2,h3,h4,h5,h6,hr,i,image,img,input,li,ol,p,pre,s,svg,table,tbody,td,th,thead,title,tr,u,ul,use".split(
                        ","
                    );
                const attributes =
                    "align,alt,checked,class,download,height,href,id,rel,src,target,title,type,viewBox,width,xmlns".split(
                        ","
                    );
                const isUnsafe = (el: Element) =>
                    !elements.includes(el.tagName.toLowerCase()) ||
                    [...el.attributes].some(
                        ({ name, value }) =>
                            !attributes.includes(name) ||
                            (/^(href|src)$/.test(name) &&
                                !/^(https?:|mailto:|tel:|data:image\/(png|gif))/.test(
                                    new URL(value, location.href).href
                                ))
                    );
                // Capture what the wiki saves
                let saved = "";
                window.fetch = async (_url, options) => {
                    if (options?.body) saved = String(options.body);
                    return new Response("");
                };
                const problems = [];
                for (let i = 0; i < 1000 && problems.length < 3; i += 1) {
                    const html = build(3);
                    const event = new Event("paste", { cancelable: true });
                    Object.assign(event, {
                        clipboardData: {
                            getData: (type: string) =>
                                type === "text/html" ? html : ""
                        }
                    });
                    input.value = "";
                    input.dispatchEvent(event);
                    const markdown = input.value;
                    // Apply twice, as editing again must not change anything
                    for (let pass = 0; pass < 2; pass += 1) {
                        input.value ||= "empty"; // Nothing would delete the page
                        click(".of-apply");
                        const article = document.getElementById("pasted")!;
                        const unsafe = [...article.querySelectorAll("*")]
                            .filter(isUnsafe)
                            .map((el) => el.outerHTML);
                        if (i % 20 === 0) {
                            saved = "";
                            click(".of-put");
                            // Uploading checks the server first
                            while (!saved)
                                await new Promise((resolve) =>
                                    setTimeout(resolve)
                                );
                            const loaded = new DOMParser()
                                .parseFromString(saved, "text/html")
                                .getElementById("pasted")!;
                            if (loaded.innerHTML !== article.innerHTML) {
                                unsafe.push(`Loaded as ${loaded.innerHTML}`);
                            }
                        }
                        if (unsafe.length) {
                            problems.push({ pass, html, markdown, unsafe });
                        }
                        click(".of-edit");
                    }
                }
                return problems;
            },
            [
                "&lt;x-a onclick=1>&lt;/x-a>",
                "&lt;",
                "x-a onclick=1>&lt;/x-a>",
                "&lt;img src=x onerror=1>",
                "[z](javascript:1)",
                "[",
                "](javascript:1)",
                "]",
                "(javascript:1)",
                "`",
                "``",
                "```",
                "\\",
                "*",
                "~",
                "- ",
                "1. ",
                "&gt; ",
                "|",
                "| a |",
                "!",
                " ",
                "a",
                "a@b",
                "https://x",
                "\n",
                "\n\n",
                "&#13;",
                "\u2028",
                "&nbsp;",
                "&amp;lt;x-a>",
                "<br>",
                "<img alt='q`|](javascript:1)' src='r`|'>",
                "<img alt='\n\n&lt;x-a onclick=1>&lt;/x-a>' src='data:image/png;id=overview;width=1;height=1;base64,AA'>",
                "<img src=x onerror=1>",
                "<a href=' java&#10;script:1'>l</a>",
                "<a href='&#1;javascript:1'>l</a>",
                "<a href='x) [m](javascript:1)'>l</a>",
                "<a href='data:text/html,1'>l</a>",
                "<svg><title>`|](javascript:1)</title><image href='s'/></svg>",
                "<svg><foreignObject><title>`[t](javascript:1)\n\n&lt;x-a></title></foreignObject><use href='#`|'/></svg>",
                "<math><mtext><a href='javascript:1'>l</a></mtext><annotation-xml encoding='text/html'><b onclick=1>k</b></annotation-xml></math>",
                "<table><tr><td>|<table><tr><td>`|</td></tr></table></td><td><code>|[z](javascript:1)</code></td></tr></table>",
                "<script>1</script>",
                "<style>*{}</style>"
            ]
        );
        expect(problems).toEqual([]);
    });

    for (const [name, html, markdown] of [
        ["preformatted text", "<pre>a\nb</pre>", "```\na\nb\n```"],
        ["spaces inside bold", "<b>Note: </b>text", "**Note:** text"],
        ["empty formatting", "a<b></b>b", "ab"],
        [
            "nested lists",
            "<ul><li>a<ul><li>b</li></ul><ol><li>c</li></ol></li><li>d</li></ul>",
            "- a\n  - b\n  1. c\n- d"
        ],
        [
            "line breaks in table cells",
            "<table><tr><th>a<br>b</th></tr><tr><td><p>c</p><p>d</p></td></tr></table>",
            "| a b |\n| --- |\n| c d |"
        ],
        ["anchors without an address", '<a name="x">text</a>', "text"],
        ["images without alt text", '<img src="a.png">', "![](a.png)"],
        [
            "links after an exclamation mark",
            'Wow!<a href="y">z</a>',
            "Wow\\![z](y)"
        ],
        [
            "addresses before punctuation",
            'See <a href="https://a.example">https://a.example</a>.',
            "See [https://a.example](https://a.example)."
        ]
    ]) {
        test(`converts ${name}`, async ({ page }) => {
            expect(await paste(page, html)).toBe(markdown);
        });
    }
});
