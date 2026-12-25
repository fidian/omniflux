import { goto } from "./util";
import { test, expect, type Page } from "@playwright/test";

type Result = { markdown: string[]; html: string[]; hrefs: string[] };

/**
 * Opens and applies a page several times without changing anything. Starts from
 * Markdown, or from HTML as an older wiki could have saved it.
 */
function applyOften(page: Page, start: { markdown?: string; html?: string }) {
    return page.evaluate(({ markdown, html }) => {
        const input = document.querySelector<HTMLTextAreaElement>(".of-input")!;
        const click = (selector: string) =>
            document.querySelector<HTMLElement>(selector)!.click();
        const article = () => document.querySelector("article#often")!;
        const result: Result = { markdown: [], html: [], hrefs: [] };

        if (!document.body.classList.contains("of-edit-flag")) {
            click(".of-edit");
        }

        input.value = markdown ?? "x";
        click(".of-apply");
        if (html) article().innerHTML = html;
        result.hrefs = [...article().querySelectorAll("a")].map((a) =>
            a.getAttribute("href")!
        );

        for (let i = 0; i < 6; i += 1) {
            result.html.push(article().innerHTML.trim());
            click(".of-edit");
            result.markdown.push(input.value);
            click(".of-apply");
        }

        return result;
    }, start) as Promise<Result>;
}

const same = (value: string) => Array(6).fill(value);

// Markdown that has to come back exactly, and where its links go
const markdowns: [string, ...string[]][] = [
    // Encoded addresses without a page
    ["[x](#a%0Ab)", "#a%0Ab"],
    ["[x](#%2541)", "#%2541"],
    [
        "[x](#%250A%250A%253Cx-a%253E%253Cimg%20src=x%20onerror=hacked=1%253E%253C/x-a%253E)",
        "#%250A%250A%253Cx-a%253E%253Cimg%20src=x%20onerror=hacked=1%253E%253C/x-a%253E"
    ],
    // Main page
    ["[🏠](#)", "#"],
    ["[↑](#)", "#"],
    ["[Main Page](#)", "#"],
    // Formatting after an address
    ["[https://a.b/c](https://a.b/c)**. Note** this", "https://a.b/c"],
    ["[https://a.b/c](https://a.b/c)*.*", "https://a.b/c"],
    ["[https://a.b/c](https://a.b/c)~~,~~", "https://a.b/c"],
    ["[https://a.b/c](https://a.b/c)[.](u)", "https://a.b/c", "u"],
    ["[https://a.b/c](https://a.b/c).**b**", "https://a.b/c"],
    ["[a@b.c](mailto:a@b.c)**. Note** this", "mailto:a@b.c"],
    ["[a@b.c](mailto:a@b.c)*.*", "mailto:a@b.c"],
    ["https://a.b/c. **Note** this", "https://a.b/c"],
    // Backslashes
    [
        "[https://x.y/?ids\\[]=1,](https://x.y/?ids[]=1,)",
        "https://x.y/?ids[]=1,"
    ],
    ["[**https://x.y/?a\\[]**,](u)", "u"],
    ["https://x.y/?ids[]=1, 2", "https://x.y/?ids[]=1"],
    ["[C:\\\\](#P)", "#P"],
    ["[C:\\\\\\\\](u)", "u"],
    ["[**C:\\**](u)", "u"],
    ["[https://a.b/s\\\\](https://a.b/s\\)", "https://a.b/s\\"],
    ["C:\\\\[x](u)", "u"],
    // Addresses as labels have no formatting
    [
        "[https://x.y/?f\\[a]=*&f\\[b]=*,](https://x.y/?f[a]=*&f[b]=*,)",
        "https://x.y/?f[a]=*&f[b]=*,"
    ],
    ["[https://x.y/~a\\\\]~b](https://x.y/~a\\]~b)", "https://x.y/~a\\]~b"],
    ["[a\\~b~@c.d](mailto:a\\~b~@c.d)", "mailto:a\\~b~@c.d"],
    ["[**bold**](https://x.y/)", "https://x.y/"],
    // Labels that would end a wiki link early
    ["[a]](#p)", "#p"],
    ["[a]](#a)", "#a"],
    ["[a]]b](#p)", "#p"],
    ["[[a-b|a|b]]", "#a-b"],
    ["[[p|C:\\\\]]", "#p"],
    // Text that looks like a link or a checkbox
    ["\\[[p]] and \\[[ -f x ]]"],
    ["- \\[x] a\n- [x] b\n- [ ] \\[[c]]"],
    ["- \\[X] a\n- \\[ ] b"],
    ["[\\[](#) b [[p]]", "#", "#p"],
    ["\\[[[a-b|a]] b", "#a-b"],
    // Images
    ["![x](#)"],
    ["![a]b](c) [![d](e)](u)", "u"],
    ["![C:\\](c)"],
    ["![a  b\u00a0\u00a0c `d`](i)"],
    ["[![Logo | Company](i.png)](u)", "u"],
    ["[![C:\\dir <x> [y  z\u00a0](i)](u) ]\\](v)", "u"],
    ["[![[](i)](u) [[p]]", "u", "#p"],
    ["[[p|![[a | b](i)]] c", "#p"],
    [
        "| [![a \\| [b](i)](u) | [[p\\|![C:\\\\| b](i)]] |\n| ------------------ | -------------------- |\n| c                  | d                    |",
        "u",
        "#p"
    ],
    // Page links only end at ]]
    ["[[p|![Fig [1] x](i)]]", "#p"],
    ["[[p|![`a` b`](i)]] `c`", "#p"],
    // An @ at the end of an address
    ["https://social.example/@ b", "https://social.example/@"],
    ["a@ (b@)."],
    // Real email addresses next to punctuation
    [
        "(a@b.c), 'a@b.c': a@b.c;",
        "mailto:a@b.c",
        "mailto:a@b.c",
        "mailto:a@b.c"
    ],
    ["a@www.b.c **a@b.c**", "mailto:a@www.b.c", "mailto:a@b.c"],
    ["Email:[a@b.c](mailto:a@b.c)", "mailto:a@b.c"],
    ["a/[b@c.d](mailto:b@c.d)", "mailto:b@c.d"],
    ["xwww.a@b.c", "mailto:xwww.a@b.c"],
    ["WWW.a@b.c a/www.a@b.c"],
    ["[*a*@c.d](mailto:*a*@c.d)", "mailto:*a*@c.d"],
    ["[a@b.c](mailto:a@b.c)![i](j)", "mailto:a@b.c"],
    // Other addresses with an @ are not email addresses
    ["(www.a.b/@x) www.a@b.c a.b/@x"],
    ["ssh://git@a.b/c (ftp://a:b@c.d) git+ssh://a/b@c.d"],
    [
        "[a@b.c](mailto:a@b.c),[https://a.b/@x](https://a.b/@x)",
        "mailto:a@b.c",
        "https://a.b/@x"
    ],
    ["a@[https://a.b/@x](https://a.b/@x)", "https://a.b/@x"],
    ["[http://[::1]]", "http://[::1]"],
    // Links and images after an address without a host
    ["https://[t](u)", "u"],
    ["https://[t]](u)", "u"],
    ["https://[[p]] https://![i](j)", "#p"],
    ["https://[::1]/a [t](u)", "https://[::1]/a", "u"],
    // Punctuation around addresses
    ["https://a.b/c- https://a.b/c_", "https://a.b/c-", "https://a.b/c_"],
    ["((https://a.b/p)).", "https://a.b/p"],
    ["„https://a.b/p“", "https://a.b/p"],
    ["»https://a.b/p«", "https://a.b/p"],
    ["»https://a.b/p…«", "https://a.b/p"],
    ["«https://a.b/p»", "https://a.b/p"],
    ["『【《https://a.b/p》】』", "https://a.b/p"],
    ["https://a.b/p、，．：；！？", "https://a.b/p"],
    ["https://a.b/p؟ https://a.b/p।", "https://a.b/p", "https://a.b/p"],
    ["https://a.b/（x）", "https://a.b/（x）"],
    ["«『【《a@b.c", "mailto:a@b.c"],
    ["„a@b.c“ »a@b.c«", "mailto:a@b.c", "mailto:a@b.c"],
    ["(@b"],
    ["http://”"],
    // Emails that would be read in another way
    ["[(a@b.c](mailto:(a@b.c)", "mailto:%28a@b.c"],
    ["[a@b.c](a@b.c)", "a@b.c"],
    ["[http://a@b.c](mailto:http://a@b.c)", "mailto:http://a@b.c"]
];

// HTML from an older wiki, its Markdown, and where its links go
const saved: [string, string, ...string[]][] = [
    ['<a href="#">🏠</a>', "[🏠](#)", "#"],
    ['<a href="#">日本語</a>', "[日本語](#)", "#"],
    [
        '<a href="https://x.y/?ids[]=1,">https://x.y/?ids[]=1,</a>',
        "[https://x.y/?ids\\[]=1,](https://x.y/?ids[]=1,)",
        "https://x.y/?ids[]=1,"
    ],
    [
        '<a href="https://a.b/x]">https://a.b/x]</a>',
        "[https://a.b/x]](https://a.b/x])",
        "https://a.b/x]"
    ],
    [
        '<a href="https://a.b\\c">https://a.b\\c</a>',
        "[https://a.b\\c](https://a.b\\c)",
        "https://a.b\\c"
    ],
    [
        '<a href="https://a.b/c">https://a.b/c</a><b>.</b>',
        "[https://a.b/c](https://a.b/c)**.**",
        "https://a.b/c"
    ],
    ["http://”`", "http://”\\`"],
    [
        '<a href="https://nas.example/share\\">https://nas.example/share\\</a>',
        "[https://nas.example/share\\\\](https://nas.example/share\\)",
        "https://nas.example/share\\"
    ],
    [
        '<a href="https://x.y/?f[a]=*&amp;f[b]=*,">https://x.y/?f[a]=*&amp;f[b]=*,</a>',
        "[https://x.y/?f\\[a]=*&f\\[b]=*,](https://x.y/?f[a]=*&f[b]=*,)",
        "https://x.y/?f[a]=*&amp;f[b]=*,"
    ],
    ['<a href="#p">a|b]</a>', "[a|b]](#p)", "#p"],
    ['<a href="#a-b">a|b</a>', "[[a-b|a|b]]", "#a-b"],
    // Image texts have no escapes
    [
        '<img src="i" alt="a](b\n\n<x-a>c</x-a>" title="t">',
        "![a] (b <x-a>c</x-a>](i)"
    ],
    [
        '<a href="u"><img src="i" alt="a]b `c`&#10;d](e" title="t"></a>',
        "[![a b  c  d (e](i)](u)",
        "u"
    ],
    [
        '<a href="#p"><img src="i" alt="a]]b](c]" title="t"></a>',
        "[[p|![a] ]b] (c] ](i)]]",
        "#p"
    ],
    [
        '<a href="#p"><img src="i" alt="a]\n b&#13;c\u2028d" title="t"></a>',
        "[[p|![a] b c d](i)]]",
        "#p"
    ],
    [
        '<a href="mailto:a@b.c">write a@b.c</a>',
        "[write a@b.c](mailto:a@b.c)",
        "mailto:a@b.c"
    ],
    [
        '<a href="mailto:*a*@c.d">*a*@c.d</a>',
        "[*a*@c.d](mailto:*a*@c.d)",
        "mailto:*a*@c.d"
    ],
    [
        '<a href="#p">x]]<img src="i" alt="a]b" title="t"></a>',
        "[x]]![a b](i)](#p)",
        "#p"
    ],
    [
        '<svg width="1" height="1"><title>a](b\nc</title><image id="of-image-1" width="1" height="1" href="data:image/png;id=of-image-1;width=1;height=1;base64,AAAA"></image></svg>',
        "![a] (b c](data:image/png;id=of-image-1;width=1;height=1;base64,AAAA)"
    ]
];

test("Pages stay the same when applied often", async ({ page }) => {
    test.slow();
    await goto(page, "often");

    for (const [markdown, ...hrefs] of markdowns) {
        await test.step(markdown, async () => {
            const result = await applyOften(page, { markdown });
            expect(result.markdown).toEqual(
                same(markdown.replace("mailto:(a", "mailto:%28a"))
            );
            expect(new Set(result.html.slice(1)).size).toBe(1);
            expect(
                result.hrefs.map((href) => href.replace(":(", ":%28"))
            ).toEqual(hrefs);
        });
    }

    for (const [html, markdown, ...hrefs] of saved) {
        await test.step(html, async () => {
            const result = await applyOften(page, { html: `<p>${html}</p>` });
            expect(result.markdown).toEqual(same(markdown));
            expect(new Set(result.html.slice(1)).size).toBe(1);

            if (!/<img|<svg/.test(html)) {
                expect(result.html[5]).toContain(
                    hrefs.length ? `href="${hrefs[0]}"` : html
                );
            }

            expect(result.hrefs).toEqual(
                hrefs.map((href) => href.replace("&amp;", "&"))
            );
        });
    }

    expect(await page.evaluate(() => "hacked" in window)).toBe(false);
});

test("Labels that are the address have no formatting", async ({ page }) => {
    await goto(page, "often");
    const links = [
        ["https://x.y/\\**b**\\[", "https://x.y/\\**b**["],
        ["u**b**\\`", "u**b**%60", "u**b**`"],
        ["!x*a*\\@c.d", "mailto:!x*a*\\@c.d", "!x*a*\\@c.d"]
    ];

    for (const [label, href, text = href] of links) {
        const markdown = `[${label}](${href})`;
        const result = await applyOften(page, { markdown });
        expect(result.markdown).toEqual(same(markdown));
        expect(result.hrefs).toEqual([href]);
        expect(await page.locator("article#often a").innerHTML()).toBe(text);
    }

    // The same text with another address has formatting
    await applyOften(page, { markdown: "[u**b**](v)" });
    await expect(page.locator("article#often a b")).toHaveText("b");
});

test("Web addresses with an @ are not email addresses", async ({ page }) => {
    await goto(page, "often");
    const urls = [
        "https://a.b/@x",
        "https://a.b/@x@c.d",
        "https://user@host.example/"
    ];
    const around = [
        ["(", ")"],
        ["[", "]"],
        ['"', '"'],
        ["'", "',"],
        ["“", "”."],
        ["«", "»"],
        ["（", "）。"],
        ["<", " >"],
        ["*", "*"],
        ["**(", ")**"],
        ["~~", "~~"],
        ["Mastodon:", ""],
        ["me/", "!"],
        ["a@b.c,", ";", "mailto:a@b.c"]
    ];

    for (const url of urls) {
        for (const [before, after, ...emails] of around) {
            const markdown = before + url + after;
            await test.step(markdown, async () => {
                const result = await applyOften(page, { markdown });
                expect(result.hrefs).toEqual([...emails, url]);
                expect(new Set(result.html).size).toBe(1);
                expect(new Set(result.markdown).size).toBe(1);
            });
        }
    }

    // Links that were saved as email addresses keep their address
    for (const text of ["Mastodon:https://a.b/@x", "www.a.b/@x"]) {
        const { hrefs, html, markdown } = await applyOften(page, {
            html: `<p><a href="mailto:${text}">${text}</a></p>`
        });
        expect(hrefs).toEqual(["mailto:" + text]);
        expect(html[5]).toContain(`href="mailto:${text}"`);
        expect(markdown).toEqual(same(`[${text}](mailto:${text})`));
    }
});

test("Text before an email address is not part of the link", async ({
    page
}) => {
    await goto(page, "often");
    const { hrefs, html, markdown } = await applyOften(page, {
        markdown: "Email:a@b.c a/b@c.d a@b.c![i](j)"
    });
    expect(hrefs).toEqual(["mailto:a@b.c", "mailto:b@c.d", "mailto:a@b.c"]);
    expect(new Set(html).size).toBe(1);
    expect(markdown).toEqual(
        same(
            "Email:[a@b.c](mailto:a@b.c) a/[b@c.d](mailto:b@c.d) [a@b.c](mailto:a@b.c)![i](j)"
        )
    );
});

test("Attributes of custom elements never become code", async ({ page }) => {
    await goto(page, "often");
    const hack = "<x-b><img src=x onerror=window.hacked=1></x-b>";
    const values = [
        `</x-a>\n\n${hack}`,
        `x" ><script>window.hacked=1</script></x-a>\n\n${hack}`,
        `a</title>${hack}`,
        "a > b < c & &lt;",
        // Characters that could be used as marks
        "\ufffe<\uffff>\ufffd\ue000"
    ];
    const result = await page.evaluate((values) => {
        // Older browsers do not escape < and > in attributes
        const { get } = Object.getOwnPropertyDescriptor(
            Element.prototype,
            "outerHTML"
        )!;
        Object.defineProperty(Element.prototype, "outerHTML", {
            get() {
                return get!
                    .call(this)
                    .replace(/&lt;/g, "<")
                    .replace(/&gt;/g, ">");
            }
        });
        const input = document.querySelector<HTMLTextAreaElement>(".of-input")!;
        const click = (selector: string) =>
            document.querySelector<HTMLElement>(selector)!.click();
        const article = () => document.querySelector("article#often")!;
        input.value = "x";
        click(".of-apply");
        // Two inputs replace the attributes of the form
        article().innerHTML =
            '<x-a><form><input name="attributes"><input name="attributes"></form><b>b</b>\ufffe\uffff<script type="x">"<i title=\'<\'>"</script></x-a>';
        const find = () => [
            article().querySelector("x-a")!,
            article().querySelector("form")!,
            article().querySelector("b")!
        ];
        for (const el of find()) {
            values.forEach((value, i) => el.setAttribute(`data-${i}`, value));
        }
        const start = article().innerHTML.trim();
        const seen = [];
        for (let i = 0; i < 3; i += 1) {
            click(".of-edit");
            const markdown = input.value;
            click(".of-apply");
            seen.push({
                markdown,
                same: article().innerHTML.trim() === start,
                values: find().map((el) =>
                    values.map((_, i) => el.getAttribute(`data-${i}`))
                )
            });
        }
        return seen;
    }, values);

    for (const { markdown, same, values: found } of result) {
        expect(markdown).toBe(result[0].markdown);
        expect(markdown.match(/<\/x-a>/g)).toHaveLength(1);
        expect(markdown).toContain("\"<i title='<'>\"");
        expect(markdown).toContain('"\ufffe&lt;\uffff&gt;\ufffd\ue000"');
        expect(markdown).toContain("</b>\ufffe\uffff<script");
        expect(same).toBe(true);
        expect(found).toEqual([values, values, values]);
    }

    await expect(page.locator("article#often :is(img, x-b)")).toHaveCount(0);
    expect(await page.evaluate(() => "hacked" in window)).toBe(false);
});

test("Formatting around email addresses is read", async ({ page }) => {
    await goto(page, "often");
    const link = '<a href="mailto:a@b.c">a@b.c</a>';
    const marks = { "*": "i", "**": "b", "~": "u", "~~": "s" };

    for (const [mark, tag] of Object.entries(marks)) {
        const wrap = (text: string) => mark + text + mark;
        const html = (text: string) => `<${tag}>${text}</${tag}>`;

        for (const [markdown, expected] of [
            [`(${wrap("Email:a@b.c")})`, `(${html("Email:" + link)})`],
            [`Email:${wrap("a@b.c")}`, `Email:${html(link)}`],
            [`(${wrap("Email")}:a@b.c)`, `(${html("Email")}:${link})`],
            [`-${wrap("Email")}:a@b.c`, `-${html("Email")}:${link}`],
            [`(${wrap("a@b.c")})`, `(${html(link)})`],
            [`(${wrap("Email")}(a@b.c`, `(${html("Email")}(${link}`],
            [`a/${wrap("a@b.c")}/b`, `a/${html(link)}/b`]
        ]) {
            await test.step(markdown, async () => {
                const result = await applyOften(page, { markdown });
                expect(
                    result.html.map((text) =>
                        text.replace(/ target="_blank" rel="[^"]*"/g, "")
                    )
                ).toEqual(same(`<p>${expected}</p>`));
                expect(new Set(result.markdown).size).toBe(1);
            });
        }
    }
});

test("Long spaces are converted quickly", async ({ page }) => {
    await goto(page, "often");
    const { markdown, duration } = await page.evaluate(() => {
        const click = (selector: string) =>
            document.querySelector<HTMLElement>(selector)!.click();
        click(".of-apply");
        const spaces = "\u00a0".repeat(100000);
        document.querySelector("article#often")!.innerHTML =
            `<h1><img src="i" alt="a${spaces}b"></h1>`;
        const start = performance.now();
        click(".of-edit");
        return {
            markdown:
                document.querySelector<HTMLTextAreaElement>(".of-input")!.value,
            duration: performance.now() - start
        };
    });
    expect(markdown.length).toBe(100010);
    expect(duration).toBeLessThan(5000);
});

test("Long spaces in a paragraph are converted quickly", async ({ page }) => {
    test.slow();
    await goto(page, "often");
    const { markdown, duration } = await page.evaluate(() => {
        const click = (selector: string) =>
            document.querySelector<HTMLElement>(selector)!.click();
        click(".of-apply");
        const spaces = "\u00a0".repeat(200000);
        // Text gets single spaces, but image texts keep all of them
        document.querySelector("article#often")!.innerHTML =
            `<p><img src="i" alt="a${spaces}b"></p><p>c</p>`;
        const start = performance.now();
        click(".of-edit");
        return {
            markdown:
                document.querySelector<HTMLTextAreaElement>(".of-input")!.value,
            duration: performance.now() - start
        };
    });
    expect(markdown.length).toBe(200011);
    expect(duration).toBeLessThan(5000);
});

test("Long text without spaces is converted quickly", async ({ page }) => {
    test.slow();
    await goto(page, "often");
    const duration = await page.evaluate(() => {
        const input = document.querySelector<HTMLTextAreaElement>(".of-input")!;
        const click = (selector: string) =>
            document.querySelector<HTMLElement>(selector)!.click();
        const start = performance.now();
        for (const part of [
            "a@",
            "a@:",
            "a@b",
            "a/",
            "a:",
            "www.",
            "@",
            "://"
        ]) {
            input.value = part.repeat(40000) + "://";
            click(".of-apply");
            click(".of-edit");
            input.value = part.repeat(40000);
            click(".of-apply");
            click(".of-edit");
        }
        // Only the start of a word can start another address
        input.value = "a@" + "b".repeat(200000);
        click(".of-apply");
        return performance.now() - start;
    });
    expect(duration).toBeLessThan(15000);
});

test("Text that looks like an image never loads anything", async ({ page }) => {
    const requests: string[] = [];
    await page.route("http://images.example/**", (route) => {
        requests.push(route.request().url());
        return route.abort();
    });
    await goto(page, "often");
    const result = await applyOften(page, {
        html: `<p>${[
            "![x](http://images.example/1)",
            "[![y](http://images.example/2)](v)",
            "*a*@c.d ![z](http://images.example/3)"
        ]
            .map((text) => `<a href="u">${text}</a>`)
            .join(" ")} <a href="mailto:*a*@c.d">*a*@c.d</a></p>`
    });
    expect(result.html[5]).not.toContain("<img");
    expect(result.markdown[5]).toContain("[*a*@c.d](mailto:*a*@c.d)");
    expect(new Set(result.markdown).size).toBe(1);

    // A real image loads, so earlier requests would have been seen by now
    const loading = page.waitForRequest("http://images.example/real");
    await applyOften(page, { markdown: "![x](http://images.example/real)" });
    await loading;
    expect(requests.filter((url) => !url.endsWith("/real"))).toEqual([]);
});

test("Links to the main page can have any label", async ({ page }) => {
    await goto(page, "often");
    const { hrefs, markdown } = await applyOften(page, {
        markdown: "[[|🏠]] [[|Main]]"
    });
    expect(hrefs).toEqual(["#", "#"]);
    expect(markdown).toEqual(same("[🏠](#) [Main](#)"));
});

test("Line breaks in saved addresses are encoded", async ({ page }) => {
    await goto(page, "often");
    const { markdown, html } = await applyOften(page, {
        html: '<p><a href="#a&#10;&#10;<x-a onclick=hacked=1>b</x-a>">x</a> <a href="#\u2028<x-a>c</x-a>">y</a></p>'
    });
    expect(markdown[0]).not.toMatch(/[\n\u2028]/);
    expect(markdown).toEqual(same(markdown[0]));
    expect(html[5]).toContain("#a%0a%0a");
    await expect(page.locator("article#often x-a")).toHaveCount(0);

    // With parentheses that have to be encoded as well
    const other = await applyOften(page, {
        html: '<p><a href="u(&#10;&#10;v">x</a></p>'
    });
    expect(other.markdown).toEqual(same("[x](u%28%0a%0av)"));
});

test("Image references to any page ID stay the same", async ({ page }) => {
    await goto(page, "often");
    const ids = [
        "a (b",
        "cafe\u0301",
        "\n\n<x-a><img src=x onerror=hacked=1></x-a>\n\n"
    ];
    for (const [i, id] of ids.entries()) {
        await page.evaluate(
            ({ i, id }) => {
                const article = document.createElement("article");
                article.id = id;
                article.innerHTML = `<svg width="1" height="1"><title>i</title><image id="of-image-${i}" width="1" height="1" href="data:image/png;base64,AAAA"/></svg>`;
                document.querySelector(".of-articles")!.append(article);
            },
            { i, id }
        );
        const result = await applyOften(page, {
            html: `<p><svg xmlns="http://www.w3.org/2000/svg" class="of-image" width="1" height="1" viewBox="0 0 1 1"><title>t</title><use href="#of-image-${i}"></use></svg></p>`
        });
        expect(result.markdown).toEqual(same(result.markdown[0]));
        expect(new Set(result.html.slice(1)).size).toBe(1);
        expect(result.html[5]).toContain(`<use href="#of-image-${i}">`);
        await expect(page.locator("article#often x-a")).toHaveCount(0);
    }
    expect(await page.evaluate(() => "hacked" in window)).toBe(false);
});

test("Image references only show the image of their page", async ({ page }) => {
    await goto(page, "often");
    await page.evaluate(() => {
        const image = (id: string) =>
            `<svg width="1" height="1"><title>i</title><image id="of-image-${id}" width="1" height="1" href="data:image/png;base64,AAAA"/></svg>`;
        document.querySelector("article.index")!.innerHTML = image("main");
        const other = document.createElement("article");
        other.id = "other";
        other.innerHTML = image("other");
        document.querySelector(".of-articles")!.prepend(other);
    });
    const missing = await applyOften(page, { markdown: "![x](#missing)" });
    expect(missing.markdown).toEqual(same("![x](#missing)"));
    expect(missing.html[5]).not.toContain("of-image-");

    const main = await applyOften(page, { markdown: "![x](#)" });
    expect(main.markdown).toEqual(same("![x](#)"));
    expect(main.html[5]).toContain('href="#of-image-main"');
});

test("Pasted links never turn into code", async ({ page }) => {
    await goto(page, "often");
    let payload = "\n\n<x-a><img src=x onerror=window.hacked=1></x-a>\n\n";
    let links = "";
    for (let i = 0; i < 6; i += 1) {
        payload = encodeURIComponent(payload);
        links += `<a href="#${payload}">link${i}</a> `;
    }
    const markdown = await page.evaluate((html) => {
        const input = document.querySelector<HTMLTextAreaElement>(".of-input")!;
        const event = new Event("paste", { cancelable: true });
        Object.assign(event, {
            clipboardData: {
                getData: (type: string) => (type === "text/html" ? html : "")
            }
        });
        input.value = "";
        input.focus();
        input.dispatchEvent(event);
        return input.value;
    }, links);
    expect(markdown).toContain("link5");
    const result = await applyOften(page, { markdown });
    expect(result.markdown).toEqual(same(result.markdown[0]));
    await expect(page.locator("article#often :is(img, x-a)")).toHaveCount(0);
    expect(await page.evaluate(() => "hacked" in window)).toBe(false);
});
