import { goto } from "./util";
import { test, expect, Page } from "@playwright/test";

async function apply(page: Page, markdown: string) {
    await page.locator(".of-input").fill(markdown);
    await page.click(".of-apply");
}

/**
 * Applies the Markdown on a new page, then edits and applies again. The
 * Markdown must be the same both times and the HTML must not change.
 */
async function roundTrip(page: Page, markdown: string, expected = markdown) {
    await goto(page, "round-trip");
    await apply(page, markdown);
    const article = page.locator("article#round-trip");
    const html = await article.innerHTML();
    await page.click(".of-edit");
    await expect(page.locator(".of-input")).toHaveValue(expected);
    await page.click(".of-apply");
    expect(await article.innerHTML()).toBe(html);

    return article;
}

test("Code blocks keep trailing spaces and blank lines", async ({ page }) => {
    const code = "a  \n\n\n\n\n  \nb\t\n";
    const article = await roundTrip(
        page,
        `Text\n\n\`\`\`txt\n${code}\`\`\`\n\nMore`
    );
    expect(await article.locator("code").textContent()).toBe(code);
});

test("Code blocks in quotes keep trailing spaces and blank lines", async ({
    page
}) => {
    const article = await roundTrip(
        page,
        "> Quote\n>\n> ```\n> a  \n>\n>\n>\n>\n> b\n> ```"
    );
    expect(await article.locator("blockquote code").textContent()).toBe(
        "a  \n\n\n\n\nb\n"
    );
});

test("Custom elements keep trailing spaces and blank lines", async ({
    page
}) => {
    await roundTrip(
        page,
        "One\n\n<raw-html><pre>a  \n\n\n\n\nb</pre></raw-html>\n\nTwo"
    );
});

test("Changing list type or outdenting keeps every item", async ({ page }) => {
    await goto(page, "round-trip");
    await apply(page, "- a\n1. b\n2. c\n- d");
    const article = page.locator("article#round-trip");
    await expect(article.locator("li")).toHaveText(["a", "b", "c", "d"]);
    await expect(article.locator("ol > li")).toHaveText(["b", "c"]);
    await page.click(".of-edit");
    await apply(page, "  - e\n- f");
    await expect(article.locator("li")).toHaveText(["e", "f"]);
});

test("Links and images keep balanced parentheses", async ({ page }) => {
    const url = "https://en.wikipedia.org/wiki/Foo_(bar)";
    const article = await roundTrip(page, `([x](${url})) and ![y](${url}.png)`);
    await expect(article.locator("a")).toHaveAttribute("href", url);
    await expect(article.locator("img")).toHaveAttribute("src", `${url}.png`);
});

test("Link labels that look like addresses do not nest links", async ({
    page
}) => {
    const article = await roundTrip(
        page,
        "([https://a.example](https://b.example)) [a@b.example](mailto:c@d.example)"
    );
    await expect(article.locator("a")).toHaveCount(2);
    await expect(article.locator("a").first()).toHaveAttribute(
        "href",
        "https://b.example"
    );
});

test("Links touching other text keep their address", async ({ page }) => {
    const article = await roundTrip(
        page,
        "See x[https://a.example](https://a.example)y."
    );
    await expect(article.locator("a")).toHaveAttribute(
        "href",
        "https://a.example"
    );
});

test("Relative links with a matching label stay links", async ({ page }) => {
    await roundTrip(page, "[notes.txt](notes.txt)");
});

test("Links to IDs that are not normalized keep their target", async ({
    page
}) => {
    const article = await roundTrip(page, "[label](#My-Page.PNG)");
    await expect(article.locator("a")).toHaveAttribute("href", "#My-Page.PNG");
});

test("Table rows with extra cells are stable", async ({ page }) => {
    await roundTrip(
        page,
        "| a   |\n| --- |\n| b   | c   |",
        "| a   |\n| --- | --- |\n| b   | c   |"
    );
});

test("Headings stop at six levels", async ({ page }) => {
    await goto(page, "round-trip");
    await apply(page, "####### Seven\n\nText");
    await expect(page.locator("article#round-trip h6")).toHaveText("# Seven");
});

test("Deleting an image page keeps references to it", async ({ page }) => {
    await goto(page, "picture.png");
    await apply(
        page,
        "![p](data:image/png;id=of-image-1;width=1;height=1;base64,AAAA)"
    );
    await page.evaluate(() => (location.hash = "user"));
    await apply(page, "Before ![alt text](#picture.png) after");
    await expect(page.locator("article#user use")).toHaveCount(1);
    await page.evaluate(() => document.getElementById("picture.png")?.remove());
    await page.click(".of-edit");
    await expect(page.locator(".of-input")).toHaveValue(
        "Before ![alt text](#of-image-1) after"
    );
});

test("Large embedded files convert quickly", async ({ page }) => {
    const data = `data:application/octet-stream;base64,${"A".repeat(3e5)}`;
    await goto(page, "large");
    await page.evaluate((markdown) => {
        document.querySelector<HTMLTextAreaElement>(".of-input")!.value =
            markdown;
    }, `File: [f](${data})`);
    await page.click(".of-apply", { timeout: 15000 });
    expect(
        await page
            .locator("article#large a")
            .evaluate((a) => a.getAttribute("href")!.length)
    ).toBe(data.length);
});

test("Escapes, longer fences and backticks in code are stable", async ({
    page
}) => {
    const article = await roundTrip(
        page,
        "\\<x-a>text</x-a>\n\n\\[a](b) C:\\dir\\ \\\\server\n\n`` a`b ``\n\n````md\n```\ncode\n```\n````\n\n<x-a>real</x-a>",
        "\\<x-a>text</x-a>\n\n[a\\](b) C:\\dir\\ \\\\server\n\n`` a`b ``\n\n````md\n```\ncode\n```\n````\n\n<x-a>real</x-a>"
    );
    await expect(article.locator("x-a")).toHaveText("real");
    await expect(article.locator("a")).toHaveCount(0);
    await expect(article.locator("p").nth(1)).toHaveText(
        "[a](b) C:\\dir\\ \\\\server"
    );
    await expect(article.locator("p code")).toHaveText("a`b");
});

// The address that is linked, and the text around it
const autolinks: [string, string, string?][] = [
    ["https://a.example/page.", "https://a.example/page"],
    ["https://a.example/page, and", "https://a.example/page"],
    ["https://a.example/page...", "https://a.example/page"],
    ["(see https://a.example/page).", "https://a.example/page"],
    ["(https://a.example/page)", "https://a.example/page"],
    ["[https://a.example/page]", "https://a.example/page"],
    ['"https://a.example/page?"!', "https://a.example/page"],
    ["“https://a.example/page”;", "https://a.example/page"],
    ["‘https://a.example/page’:", "https://a.example/page"],
    ["「https://a.example/page」。", "https://a.example/page"],
    ["（https://a.example/page）", "https://a.example/page"],
    ["**https://a.example/page.**", "https://a.example/page"],
    ["https://a.example/page.\nNext", "https://a.example/page"],
    ["https://a.example/page. **Next**", "https://a.example/page"],
    ["https://a.example/b//", "https://a.example/b//"],
    ["https://a.example/M_(planet)", "https://a.example/M_(planet)"],
    ["(https://a.example/M_(planet)).", "https://a.example/M_(planet)"],
    ["https://a.example/((a)(b))", "https://a.example/((a)(b))"],
    ["https://a.example/?a=1,2&b=(c", "https://a.example/?a=1,2&b=(c"],
    ["https://a.example/v1.2/x_ https", "https://a.example/v1.2/x_"],
    ["http://[2001:db8::1]", "http://[2001:db8::1]"],
    ["(bob@example.com)", "mailto:bob@example.com"],
    ["“bob@example.com”, or", "mailto:bob@example.com"],
    ["Ask bob.o'neil@example.com.", "mailto:bob.o'neil@example.com"],
    ["[bob@example.com]", "mailto:bob@example.com"],
    // These really end in punctuation
    [
        "[https://a.example/page.](https://a.example/page.)",
        "https://a.example/page."
    ],
    ["[https://a.example/a?](https://a.example/a?).", "https://a.example/a?"],
    // What follows would become part of the address
    ["[https://a.example/a](https://a.example/a).**b**", "https://a.example/a"],
    ["[https://a.example/a](https://a.example/a).b", "https://a.example/a"],
    [
        "[https://a.example/a](https://a.example/a)![b](c)",
        "https://a.example/a"
    ],
    ["[text.](https://a.example/a.).", "https://a.example/a."]
];

test("Addresses in text leave out the punctuation around them", async ({
    page
}) => {
    test.slow();
    await goto(page, "round-trip");
    const article = page.locator("article#round-trip");

    for (const [markdown, href] of autolinks) {
        await test.step(markdown, async () => {
            await apply(page, markdown);
            const html = await article.innerHTML();
            await expect(article.locator("a")).toHaveCount(1);
            await expect(article.locator("a")).toHaveAttribute("href", href);
            await page.click(".of-edit");
            await expect(page.locator(".of-input")).toHaveValue(markdown);
            await page.click(".of-apply");
            expect(await article.innerHTML()).toBe(html);
            await page.click(".of-edit");
        });
    }

    for (const text of [
        "https://...",
        "https://",
        "(@)",
        "a@.",
        "`https://a.b.`"
    ]) {
        await apply(page, text);
        await expect(article.locator("a"), text).toHaveCount(0);
        await page.click(".of-edit");
        await expect(page.locator(".of-input")).toHaveValue(text);
    }
});

test("Addresses next to random text are stable", async ({ page }) => {
    test.slow();
    await goto(page, "round-trip");
    const problems = await page.evaluate(() => {
        const pieces =
            "https://a.b/c|https://a.b/(c)|d@e.f|.|,|!|?|:|)|]|\"|'|”|。|）|...| | | (| [| “|\n|x|_|/|=|**b** |`c`| [t](u)| [https://a.b/.](https://a.b/.)| ![i](j)".split(
                "|"
            );
        let seed = 7;
        const random = (max: number) =>
            (seed = (seed * 48271) % 2147483647) % max;
        const input = document.querySelector<HTMLTextAreaElement>(".of-input")!;
        const click = (selector: string) =>
            document.querySelector<HTMLElement>(selector)!.click();
        const links = () =>
            // Links with a single parenthesis in their address encode it
            [...document.querySelectorAll("article#round-trip a")].map((a) =>
                decodeURIComponent(a.getAttribute("href")!)
            );
        const problems = [];

        for (let i = 0; i < 1000; i += 1) {
            let text = "";
            for (let j = random(7) + 1; j; j -= 1) {
                text += pieces[random(pieces.length)];
            }
            input.value = `a ${text}`;
            click(".of-apply");
            const before = links();
            click(".of-edit");
            const first = input.value;
            click(".of-apply");
            const after = links();
            click(".of-edit");
            if (
                input.value !== first ||
                JSON.stringify(before) !== JSON.stringify(after)
            ) {
                problems.push([text, first, input.value, before, after]);
            }
        }

        return problems;
    });
    expect(problems).toEqual([]);
});

test("Long punctuation after an address converts quickly", async ({ page }) => {
    await goto(page, "round-trip");
    const time = await page.evaluate(() => {
        const input = document.querySelector<HTMLTextAreaElement>(".of-input")!;
        const start = performance.now();
        for (const c of [".", "(", ")", "()", ".x", "'a", "a@."]) {
            input.value = `https://a.b/${c.repeat(1e4)} ${c.repeat(1e4)}`;
            document.querySelector<HTMLElement>(".of-apply")!.click();
            document.querySelector<HTMLElement>(".of-edit")!.click();
        }
        return performance.now() - start;
    });
    expect(time).toBeLessThan(10000);
});
