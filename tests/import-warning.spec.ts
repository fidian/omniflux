import { goto, openSidebar, openSidebarSection } from "./util";
import { test, expect, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const question = (count: number) =>
    `This wiki contains ${count} script${count > 1 ? "s" : ""} that can run in your wiki. Import anyway?`;
const imported = "article#imported";

/**
 * Imports a file and returns the questions that were asked.
 */
async function importWiki(page: Page, html: string, accept = true) {
    const messages: string[] = [];
    const listener = (dialog: any) => {
        messages.push(dialog.message());
        return accept ? dialog.accept() : dialog.dismiss();
    };
    page.on("dialog", listener);
    await openSidebar(page);
    await openSidebarSection(page, ".of-import");
    const chooser = page.waitForEvent("filechooser");
    await page.click(".of-import");
    // The read finishes after the wiki's own handler, which was added first
    const read = page.evaluate(
        () =>
            new Promise<void>((resolve) => {
                const original = FileReader.prototype.readAsText;
                FileReader.prototype.readAsText = function (...args) {
                    FileReader.prototype.readAsText = original;
                    this.addEventListener("loadend", () => resolve());
                    return original.apply(this, args);
                };
            })
    );
    await (
        await chooser
    ).setFiles({
        name: "wiki.html",
        mimeType: "text/html",
        buffer: Buffer.from(html)
    });
    await read;
    page.off("dialog", listener);

    return messages;
}

const article = (html: string) =>
    `<title>Other</title><article id="imported">${html}</article>`;

const wikiHtml = (page: Page) =>
    page.evaluate(() => document.documentElement.outerHTML);

// Everything that an import can change
const content = (page: Page) =>
    page.evaluate(() => [
        document.head.innerHTML,
        document.querySelector(".of-articles")!.innerHTML,
        document.scripts.length,
        document.body.classList.contains("of-dirty-flag")
    ]);

// None of these can run in the test, or they would set "hacked"
const code: Record<string, [string, number?]> = {
    script: ["<script>hacked=1</script>"],
    "script that pretends to be OmniFlux": [
        '<script class="of-core">hacked=1</script>'
    ],
    "script in SVG": ["<svg><script>hacked=1</script></svg>"],
    "script in a custom element": [
        "<raw-html><script>hacked=1</script></raw-html>"
    ],
    "event handler": ["<img src=x oNeRrOr=hacked=1>"],
    "event handler without spaces": ["<svg/onload=hacked=1>"],
    "event handler on a custom element": ["<x-a onclick=hacked=1>a</x-a>"],
    "javascript link": ["<a href=javascript:hacked=1>a</a>"],
    "javascript link in disguise": [
        '<a href="&#1; JaVa&#10;Scr&Tab;ipt&colon;hacked=1">a</a>'
    ],
    "javascript link in SVG": [
        '<svg><a xlink:href="javascript:hacked=1">a</a></svg>'
    ],
    "animated link": [
        '<svg><a><animate attributeName="href" values="#;javascript:hacked=1"/></a></svg>'
    ],
    "form action": ["<form action=javascript:hacked=1></form>"],
    "button action": [
        "<form><button formaction=javascript:hacked=1>a</button></form>"
    ],
    iframe: ['<iframe srcdoc="<script>parent.hacked=1</script>"></iframe>'],
    object: ["<object data=javascript:hacked=1></object>"],
    embed: ["<embed src=javascript:hacked=1>"],
    "object without javascript": ["<object data=x></object>"],
    "embed without javascript": ["<embed src=x>"],
    noembed: ["<noembed>a</noembed>"],
    noframes: ["<noframes>a</noframes>"],
    xmp: ["<xmp>a</xmp>"],
    plaintext: ["<plaintext>a"],
    refresh: ['<meta http-equiv="refresh" content="999;url=x">'],
    base: ["<base target=x>"],
    template: [
        '<div><template shadowrootmode="open"><img src=x onerror=hacked=1></template></div>'
    ],
    noscript: [
        '<noscript><p title="</noscript><img src=x onerror=hacked=1>"></p></noscript>',
        2
    ],
    "text that is copied as HTML": [
        '<style id="s"><img src=x onerror=hacked=1></style><x-a data-of-transclude="#s"></x-a>'
    ],
    "link that is copied as HTML": [
        '<style id="s"><a href="javascript&colon;hacked=1">a</a></style><x-a data-of-transclude="#s"></x-a>'
    ],
    "frame that is copied as HTML": [
        '<style id="s"><iframe src=x></iframe></style><x-a data-of-transclude="#s"></x-a>'
    ],
    "plain javascript link that is copied as HTML": [
        '<style id="s"><a href="javascript:hacked=1">a</a></style><x-a data-of-transclude="#s"></x-a>'
    ],
    "comment copied into a style": [
        '<p id="s"><!--</style><img src=x onerror=hacked=1>--></p><style data-of-transclude="#s"></style>',
        2
    ],
    "link with a line break that is copied as HTML": [
        '<style id="s"><a href="java\nscr\tipt\n:hacked=1">a</a></style><x-a data-of-transclude="#s"></x-a>'
    ],
    "link with a character code that is copied as HTML": [
        '<style id="s"><a href="javascr&#105pt:hacked=1">a</a></style><x-a data-of-transclude="#s"></x-a>'
    ],
    "refresh that is copied as HTML": [
        '<style id="s"><meta http-equiv="refresh" content="999;url=x"></style><x-a data-of-transclude="#s"></x-a>'
    ],
    "comment with a tag": [
        '<p id="s"><!--</style><img src=x onerror=hacked=1>--></p>'
    ],
    "comment in SVG": [
        "<svg><desc><!--</desc><img src=x onerror=hacked=1>--></desc></svg>"
    ],
    ...Object.fromEntries(
        [
            "<style>",
            "<template>",
            "<noscript>",
            "<noembed>",
            "<noframes>",
            "<xmp>",
            "<plaintext>",
            "<x-a data-of-transclude=h1>",
            "</p>",
            "<!--"
        ].map((tag): [string, [string, number]] => [
            `${tag} in a style`,
            [`<style id="s">${tag}</style>`, tag === "<!--" ? 2 : 1]
        ])
    ),
    "HTML in an SVG style": [
        '<svg><style><a title="</style><img src=x onerror=hacked=1>"/></style></svg>',
        2
    ],
    "attribute that ends a title": [
        '<svg><title><b title="</title><img src=x onerror=hacked=1>"></b></title></svg>'
    ],
    "attribute that ends an attribute": [
        "<b title='x\" ><script>hacked=1</script>'>b</b>"
    ],
    "attribute with a tag": ['<b title="<img src=x onerror=hacked=1>">b</b>'],
    "attribute with a comment": ['<b title="a<!--">b</b>'],
    // Inputs replace properties and methods of their form
    "form that hides its attributes": [
        '<style>@keyframes k{from{opacity:.5}}</style><form style="animation:k 1s" onanimationstart="hacked=1">Hello<input name="attributes"><input name="attributes"></form>'
    ],
    ...Object.fromEntries(
        [
            "attributes",
            "getAttributeNames",
            "getAttribute",
            "matches",
            "cloneNode",
            "nodeType",
            "ownerDocument"
        ].map((name): [string, [string]] => [
            `form with an input named ${name}`,
            [
                `<form id="f" onclick="hacked=1"><input name="${name}"></form><input form="f" name="${name}">`
            ]
        ])
    ),
    "two things on one element and one on another": [
        '<a onclick=hacked=1 href="javascript:hacked=1">a</a><i onclick=hacked=1>b</i>',
        2
    ]
};

for (const [name, [html, count = 1]] of Object.entries(code)) {
    test(`Import asks about code: ${name}`, async ({ page }) => {
        await goto(page);
        const before = await content(page);
        expect(await importWiki(page, article(html), false)).toEqual([
            question(count)
        ]);
        // Canceling changes nothing, and checking does not run anything
        expect(await content(page)).toEqual(before);
        expect(await page.evaluate(() => "hacked" in window)).toBe(false);
    });
}

test("Import asks about code on the article itself", async ({ page }) => {
    await goto(page);
    const before = await content(page);
    const html = '<article id="imported" onclick="hacked=1">a</article>';
    expect(await importWiki(page, html, false)).toEqual([question(1)]);
    expect(await content(page)).toEqual(before);
});

test("Import asks about scripts outside of articles and counts all", async ({
    page
}) => {
    await goto(page);
    const html = `<script>hacked=1</script><style onload="hacked=1"></style>${article("<b onclick=hacked=1>b</b>")}`;
    expect(await importWiki(page, html)).toEqual([question(3)]);
    await expect(page).toHaveTitle("Other");
    await expect(page.locator(imported)).toHaveText("b");
    await expect(page.locator("body > script:not(.of-core)")).toHaveCount(1);
});

test("Import does not ask about code that is not copied", async ({ page }) => {
    await goto(page);
    const html = `<body onload="hacked=1"><script class="of-core">hacked=1</script><script class="of-core">hacked=1</script><style class="of-core" onload="hacked=1"></style><img src=x onerror="hacked=1"><iframe srcdoc="x"></iframe>${article("text")}`;
    expect(await importWiki(page, html)).toEqual([]);
    await expect(page.locator(imported)).toHaveText("text");
    await expect(page.locator("script.of-core")).toHaveCount(1);
    expect(await page.evaluate(() => "hacked" in window)).toBe(false);
});

test("Copied text never becomes code", async ({ page }) => {
    const hack = '<img src=x onerror="window.hacked=1">';
    const sources = [
        `<style>${hack}</style>`,
        `<!--</style></desc></title>${hack}-->`,
        `<p title="</style></title></textarea>${hack.replace(/"/g, "'")}">p</p>`,
        `<svg><style><![CDATA[${hack}]]></style></svg>`,
        "<script>window.hacked=1</script>"
    ];
    const targets = [
        "<x-a T></x-a>",
        "<svg T></svg>",
        "<svg><desc T></desc><g T></g></svg>",
        "<math><mtext T></mtext><mi T></mi></math>"
    ];
    const html = article(
        sources
            .map(
                (source, i) =>
                    `<x-s id="s${i}">${source}</x-s>` +
                    targets
                        .join("")
                        .replace(/T(?=>)/g, `data-of-transclude="#s${i}"`)
            )
            .join("")
    );
    await goto(page);
    expect(await importWiki(page, html)).toHaveLength(1);
    // Copying happens when an edit is applied
    await page.evaluate(() => (location.hash = "other"));
    await page.locator(".of-input").fill("# Other");
    await page.click(".of-apply");
    await expect(
        page.locator("[data-of-transclude='#s0'] style").first()
    ).toBeAttached();

    await expect(page.locator(`${imported} img`)).toHaveCount(0);
    expect(await page.evaluate(() => "hacked" in window)).toBe(false);
});

test("Import does not ask about a form without code", async ({ page }) => {
    await goto(page);
    const html = article(
        '<form>a<input name="attributes"><input name="attributes"><input name="matches"></form>'
    );
    expect(await importWiki(page, html)).toEqual([]);
    await expect(page.locator(imported)).toHaveText("a");
});

test("Import does nothing when the check fails", async ({ page }) => {
    await goto(page);
    const before = await content(page);
    const failed = page.waitForEvent("pageerror");
    await page.evaluate(() => {
        Document.prototype.importNode = () => {
            throw new Error("check failed");
        };
    });
    expect(await importWiki(page, article("text"))).toEqual([]);
    expect((await failed).message).toContain("check failed");
    expect(await content(page)).toEqual(before);
});

test("Import does not ask about pages without code", async ({ page }) => {
    await goto(page, "sample");
    await page
        .locator(".of-input")
        .fill(
            '# Learn onclick="x" <script>\n\n`<img onerror=x>` [javascript:](https://example.com/?a=1&onload=2) ![JavaScript: The Good Parts](a.png)\n\n```\n<script>javascript:1</script>\n```\n\n- [x] done\n\n[f.html](data:text/html;base64,AAAA)\n\n<raw-html><p style="color:red" data-of-transclude="title"></p><style>p{background:url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'%3E%3C/svg%3E");&.a{color:red}}</style></raw-html>'
        );
    await page.click(".of-apply");
    await expect(page.locator("article#sample")).toBeVisible();
    // Only the page with a custom element of its own has a script
    await page.evaluate(() =>
        document.getElementById("tilt-custom-element")!.remove()
    );
    const downloading = page.waitForEvent("download");
    await page.keyboard.press("Control+s");
    const saved = await readFile((await (await downloading).path())!, "utf-8");
    await page.evaluate(() => (location.hash = ""));
    await page.reload();
    expect(await importWiki(page, saved)).toEqual([]);
    await expect(page.locator("article#sample")).toHaveCount(1);
});

test("Import asks once about a wiki with its own custom element", async ({
    page
}) => {
    await goto(page);
    expect(await importWiki(page, await wikiHtml(page), false)).toEqual([
        question(1)
    ]);
});
