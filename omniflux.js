// @ts-check

/**
 * State
 */

let currentId = ""; // Current page ID, derived from URL hash
/** @type {HTMLElement | undefined} */
let currentArticleEl; // Current page's article element
let editing = false; // Whether the editor is open or not
/** @type {{ handle: FileSystemFileHandle, content: string } | null} */
let autosaveFile = null; // The file and what it should contain. If truthy, autosave is enabled
let autoput = false; // If truthy, WebDAV-based autosave is enabled
let uploadAsked = false; // Whether the next upload is wanted without autoput
/** @type {ReturnType<typeof setTimeout>} */
let saveTimeout; // For showing the "saved" message
/** @type {ReturnType<typeof setTimeout>} */
let searchTimeout; // For debounce
let webdav = false; // Whether WebDAV is available for saving
let initialMarkdown = ""; // Editor content before any changes are made
let revision = 0; // Counts changes, to detect any made during a save
/** @type {Promise<any>} */
let saving = Promise.resolve(); // Settles when all requested saves are done
/** @type {Set<() => Promise<void>>} */
const waitingSaves = new Set(); // Saves that have not started
let serverVersion = ""; // What the server had when last loaded or saved here
let loadedTime = Date.parse(document.lastModified); // From the server, if sent

/**
 * Minification variables and functions
 */

const win = window;
const doc = document;
// Elements made here can't run code or load anything until added to the page
const inertDoc = doc.implementation.createHTMLDocument();
// Browsers update every range on each change, so many of them would be slow
const copyRange = doc.createRange();
const pathname = location.pathname;
const svgns = "http://www.w3.org/2000/svg";
const linkAttributes = {
    target: "_blank",
    rel: "noopener noreferrer"
};

/**
 * Find elements and keep track of some that are manipulated more than once.
 */
/** @type {(selector: string, root?: Document | HTMLElement) => NodeListOf<HTMLElement>} */
const querySelectorAll = (selector, root = doc) =>
    root.querySelectorAll(selector);
/**
 * This is typed to always return Element even though undefined is possible.
 * This is a deliberate choice to reduce comments in the code. Use with caution.
 * @type {(selector: string, root?: Document | HTMLElement) => HTMLElement}
 */
const querySelector = (selector, root) => querySelectorAll(selector, root)[0];
const inputEl = /** @type {HTMLInputElement} */ (querySelector(".of-input"));
const hashEl = querySelector(".of-hash");
const articlesEl = querySelector(".of-articles");
const searchResultsEl = querySelector(".of-search-results");

/**
 * @typedef {string | Element | RecursiveContentArray} RecursiveContent
 */

/**
 * @typedef {RecursiveContent[]} RecursiveContentArray
 */

/**
 * Create a DOM node
 * @type {(tag: string, content?: RecursiveContent, attrs?: object, ns?: string) => HTMLElement}
 */
const dom = (tag, content, attrs, ns) => {
    const el = /** @type {HTMLElement} */ (
        ns ? inertDoc.createElementNS(ns, tag) : inertDoc.createElement(tag)
    );

    for (const [key, value] of Object.entries(attrs || {})) {
        el.setAttribute(key, value);
    }

    /** @type {(child?: RecursiveContent) => void} */
    const append = (child) => {
        if (Array.isArray(child)) {
            child.forEach(append);
        } else if (child) {
            el.append(
                typeof child === "string" ? doc.createTextNode(child) : child
            );
        }
    };

    append(content);

    return el;
};

/** @type {(el: Element, attr: string) => string | null} */
const getAttribute = (el, attr) => el.getAttribute(attr);

/** @type {(el: Element, attrs: Record<string, string>) => void} */
const setAttributes = (el, attrs) => {
    for (const [key, value] of Object.entries(attrs)) {
        el.setAttribute(key, value);
    }
};

/**
 * Change an ID into something safe for CSS
 * @type {(str: string) => string}
 */
const cssEscape = (str) => CSS.escape(str);

/**
 * Insert text into the textarea at the current cursor position. Attempts to
 * use execCommand to allow undo/redo to work.
 * @type {(text: string) => unknown}
 */
const insertTextAtCursor = (markdown) =>
    doc.execCommand("insertText", false, markdown) ||
    inputEl.setRangeText(
        markdown,
        inputEl.selectionStart || 0,
        inputEl.selectionEnd || 0,
        "end"
    );

/** @type {(id: string) => HTMLElement | undefined} */
const getArticle = (id) =>
    querySelector(`article${id ? `#${cssEscape(id)}` : ".index"}`);

/**
 * Add an event listener to a known target or to a single element matching a selector.
 * @type {(target: string | Document | Window | Element, event: string, handler: (event: any) => void) => void}
 */
const on = (target, event, handler) =>
    (typeof target === "string"
        ? querySelector(target)
        : target
    ).addEventListener(event, handler);

/**
 * Set or remove a flag class on body.
 * @type {(flag: string, value?: boolean) => void}
 */
const setFlag = (flag, value = false) => {
    doc.body.classList.toggle(`of-${flag}-flag`, !!value);
};

/**
 * Whether the editor has changes that were not applied.
 * @type {() => boolean}
 */
const hasDraft = () => editing && inputEl.value !== initialMarkdown;

/**
 * Convert the wiki into safe HTML for saving.
 * @type {() => string}
 */
const wikiContent = () => {
    const copy = /** @type {HTMLElement} */ (
        doc.documentElement.cloneNode(true)
    );

    // Reset the sidebar to the default state
    querySelectorAll(".of-sidebar-bar [open]", copy).forEach((details) =>
        details.removeAttribute("open")
    );
    querySelector(".of-overview", copy).setAttribute("open", "");

    // Remove flag classes
    const classList = querySelector("body", copy).classList;
    [...classList].forEach((cls) => {
        if (cls.match(/^of-/)) {
            classList.remove(cls);
        }
    });

    // Clear search results, backlinks
    querySelectorAll(".of-search-results,.of-backlinks", copy).forEach(
        (el) => (el.innerHTML = "")
    );

    // The HTML parser moves whitespace after </html> into body. Drop it so it
    // does not accumulate on each save.
    return `<!DOCTYPE html>\n${copy.outerHTML.replace(/\s+(?=<\/body>[^<]*<\/html>$)/, "")}\n`;
};

/**
 * When saving locally for the first time, try to use the document title as a
 * name. Otherwise default to the existing filename. Update the timestamp at
 * the end.
 * @type {() => string}
 */
const suggestedFilename = () =>
    (pathname.split("/").pop() || doc.title).replace(
        /([-\d]*\.html?)?$/,
        `-${new Date()
            .toISOString()
            .replace(/[-:]|\..*/g, "")
            .replace("T", "-")}.html`
    );

/**
 * Convert an ID into a human readable name by replacing dashes and
 * underscores with spaces, then capitalizing the first letter of each
 * word.
 * @type {(id: string) => string}
 */
const id2Name = (id) =>
    id
        .replace(/[-_]+/g, " ")
        .replace(/(?<![\p{L}\p{M}\p{N}])\p{L}/gu, (c) => c.toUpperCase()) ||
    doc.title;

/**
 * The reverse of id2Name, used for [[Page Title]] -> page-title
 * Removes invisible characters and accents from Latin letters, changes
 * everything but letters and digits to hyphens, consolidates hyphens. Allows periods for filenames. Marks
 * only stay on letters of other scripts, where they make a different letter.
 * @type {(name: string) => string}
 */
const name2Id = (name) =>
    name
        .normalize("NFD")
        .replace(/\p{DI}/gu, "")
        .replace(/([^\p{L}\p{M}]|\p{sc=Latn})\p{M}+/gu, "$1")
        .normalize()
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}_.]+/gu, " ")
        .trim()
        .replace(/ /g, "-");

/** @type {(id: string) => string} */
const decodeId = (id) => {
    try {
        return decodeURIComponent(id);
    } catch {
        return id;
    }
};

/**
 * Find the ID of the page that an address means, if there is one. Browsers
 * encode some characters, and accents can be written in two ways.
 * @type {(id: string) => string | undefined}
 */
const findId = (id) =>
    [id, decodeId(id), decodeId(id).normalize()].find(getArticle);

/**
 * Encode a character for use in an address.
 * @type {(c: string) => string}
 */
const encodeChar = (c) =>
    c < "\x80"
        ? "%" + c.charCodeAt(0).toString(16).padStart(2, "0")
        : encodeURIComponent(c);

/**
 * Save has happened. Update flags, show toaster. Changes made while saving
 * are not in the saved copy, so those keep the wiki marked as dirty.
 * @type {(savedRevision: number) => void}
 */
const saveDone = (savedRevision) => {
    setFlag("dirty", savedRevision !== revision);
    setFlag("saved", true);
    clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => setFlag("saved"), 2000);
};

/**
 * Run saves one at a time, so an older copy can't finish last. A save that is
 * still waiting will include the newest content and isn't added again.
 * @type {(save: () => Promise<void>) => void}
 */
const queueSave = (save) => {
    if (!waitingSaves.has(save)) {
        waitingSaves.add(save);
        saving = saving.then(() => {
            // Canceling an overwrite also cancels the waiting save
            if (waitingSaves.delete(save)) {
                return save();
            }
        });
    }
};

/** @type {(where: string) => boolean} */
const confirmOverwrite = (where) =>
    confirm(
        `The wiki ${where} was changed somewhere else. Overwrite those changes?\n\nCancel keeps your edits on this page without saving them.`
    );

const stopAutosave = () => {
    autosaveFile = null;
    setFlag("autosave");
};

const stopAutoput = () => {
    autoput = false;
    setFlag("autoput");
};

/**
 * Triggered when autosaving locally and a change was made.
 * @type {() => Promise<void>}
 */
const autosaveAction = async () => {
    const file = autosaveFile;

    if (!file) return;

    try {
        const writable = await file.handle.createWritable();
        const savedRevision = revision;
        const blob = new Blob([wikiContent()]);
        await writable.write(blob);

        // The file is not touched until close(), so check it just before that
        if (
            (await (await file.handle.getFile()).text()) !== file.content &&
            !confirmOverwrite("file")
        ) {
            waitingSaves.delete(autosaveAction);
            stopAutosave();
            await writable.abort();
            return;
        }

        await writable.close();
        file.content = await blob.text();
        saveDone(savedRevision);
    } catch (err) {
        console.error("Autosave failed:", err);

        // A waiting save tries again and reports any problem
        if (!waitingSaves.has(autosaveAction)) {
            stopAutosave();
            alert("Autosave failed. Check the console for details.");
        }
    }
};

/**
 * Get the version of the wiki on the server, which is blank when the server
 * does not tell. The first one found is remembered as the version loaded here
 * unless it is newer than this page.
 * @type {() => Promise<{ version: string, etag: string }>}
 */
const checkServer = async () => {
    const { ok, headers } = await fetch(pathname, {
        method: "HEAD",
        cache: "no-store",
        signal: AbortSignal.timeout(1e4) // Don't hold up saving
    }).catch((err) => {
        if (serverVersion) throw err;

        return Response.error();
    });
    const etag = (ok && headers.get("ETag")) || "";
    const modified = (ok && headers.get("Last-Modified")) || "";
    // Apache marks the ETag of a new file as weak, but only for a second
    const version = etag.replace("W/", "") || modified;
    serverVersion ||= Date.parse(modified) > loadedTime ? "newer" : version;

    return { version, etag };
};

const autoputAction = async () => {
    const asked = uploadAsked;
    uploadAsked = false;

    try {
        let response;

        // If the server refuses a conditional request, check for changes again
        // and try once without the condition.
        for (const conditional of [true, false]) {
            const { version, etag } = await checkServer();

            // Turned off during the check
            if (!autoput && !asked) return;

            if (
                version !== serverVersion &&
                !confirmOverwrite("on the server")
            ) {
                waitingSaves.delete(autoputAction);
                uploadAsked = false;
                stopAutoput();
                return;
            }

            serverVersion = version;
            // Weak ETags never match
            const ifMatch = conditional && etag[0] === '"';
            const savedRevision = revision;
            response = await fetch(pathname, {
                method: "PUT",
                body: wikiContent(),
                headers: {
                    "Content-Type": "text/html",
                    ...(ifMatch && { "If-Match": etag })
                }
            });

            if (response.ok) {
                serverVersion = "";
                loadedTime = NaN;
                await checkServer();
                saveDone(savedRevision);
                return;
            }

            if (!ifMatch) break;
        }

        throw await response?.text();
    } catch (err) {
        console.error("WebDAV PUT failed:", err);

        // A waiting save tries again and reports any problem
        if (!waitingSaves.has(autoputAction)) {
            stopAutoput();
            alert("WebDAV PUT failed. Check the console for details.");
        }
    }
};

/**
 * @typedef {(...args: string[]) => RecursiveContent} Md2HtmlRuleHandler
 */

/**
 * @typedef {[RegExp, Md2HtmlRuleHandler][]} Md2HtmlRuleSet
 */

/**
 * For rules and rule processing, see
 * https://omniflux.wiki/#rule-processing
 * @template T
 * @type {(str: string, rules: Md2HtmlRuleSet, preserve?: boolean) => RecursiveContent}
 */
const processRules = (str, rules, preserve) => {
    /** @type {RecursiveContent} */
    let result = [];

    while (str) {
        let bestMatch = null;
        let bestHandler = null;

        for (const [regexp, handler] of rules) {
            // Nothing beats a match at the start. Large images rely on this.
            if (bestMatch?.index === 0) break;

            const match = str.match(regexp);

            if (
                match &&
                (!bestMatch ||
                    /** @type {number} */ (match.index) <
                        /** @type {number} */ (bestMatch.index))
            ) {
                bestMatch = match;
                bestHandler = handler;
            }
        }

        let skip = bestMatch?.index ?? str.length;

        if (preserve && skip) {
            result.push(str.slice(0, skip));
        }

        if (bestMatch) {
            result.push(
                /** @type NonNullable<typeof bestHandler> */ (bestHandler)(
                    ...bestMatch
                )
            );
            str = str.slice(
                /** @type {number} */ (bestMatch.index) +
                    /** @type {number} */ (bestMatch[0].length)
            );
        } else {
            str = "";
        }
    }

    return result;
};

/**
 * Find a heading in an article and use it as a title. If none exist, fallback to the ID and attempt to convert it.
 * @type {(articleEl: HTMLElement) => string}
 */
const articleTitle = (articleEl) =>
    querySelector("h1,h2,h3,h4,h5,h6", articleEl)?.textContent.trim() ||
    id2Name(articleEl.id);

/**
 * Sorts an array of arrays, where item[0] is the title.
 * @type {(a: [string, ...any[]], b: [string, ...any[]]) => number}
 */
const sortArticleList = (a, b) =>
    a[0].localeCompare(b[0], undefined, { numeric: true });

/**
 * Creates a list of links to articles. Result's array is a title, the ID, then
 * the links that point to the article.
 * @type {(linkList: Element[]) => [string, string, Element[]][]}
 */
const linksToArticles = (linkList) => {
    // Group by article
    const articles = new Map();
    for (const link of linkList) {
        const article = /** @type {HTMLElement} */ (link.closest("article"));
        const info = articles.get(article) || [
            articleTitle(article),
            article.id,
            []
        ];
        info[2].push(link);
        articles.set(article, info);
    }
    return [...articles.values()];
};

/**
 * Convert Markdown to HTML.
 */

/**
 * Make a link. Links can't be nested, so autolinks in the label are unwrapped.
 * The escape rule needs the bracket after the label to find backslashes at the
 * end. A label that is the address has no formatting.
 * @type {(label: string, attrs: { href: string }) => HTMLElement}
 */
const mdLink = (label, attrs) => {
    label = label.replace(/\\\\(?=(\\\\)*$)/g, "\\");
    const plain = /** @type {string[]} */ (
        processRules(label, [inlineRules[0]], true)
    ).join("");
    const link = dom(
        "a",
        [plain, "mailto:" + plain].some(
            (url) => mdUrl(url) === mdUrl(attrs.href)
        )
            ? plain
            : mdInline(label),
        attrs
    );
    querySelectorAll("a", link).forEach((a) => a.replaceWith(...a.childNodes));
    return link;
};

/**
 * Make a rule for content between two marks. Images, inline code and escapes
 * are matched as a whole, so a mark inside of them does not end the content.
 * Uses three groups; the first is the content.
 * @type {(start: string, end: string) => RegExp}
 */
const inlineRule = (start, end) => {
    const image = "!\\[[^`\\]]*\\]\\([^`()]+(?:\\([^`()]*\\)[^`()]*)*\\)";
    return new RegExp(
        `${start}((?:${image}|!(?!${image.slice(1)})|` +
            // Inline code, or a backtick by itself
            "(``+) (?:(?!\\2).)+\\2|`[^`]+`|`(?!.*`)|" +
            // Escapes, or other backslashes
            "\\\\[\\\\<[\\]`!]|\\\\(?![\\\\<[\\]`!])|" +
            // Match all plain text at once to be fast with embedded files
            `(?=([^\`\\\\*~[\\]!]+))\\3|[*~[\\]])+?)${end}`
    );
};

/**
 * Remove punctuation at the end of an address. A closing bracket stays when the
 * address has its opening one. One pass keeps this fast with long text.
 * @type {(url: string) => string}
 */
const trimUrl = (url) => {
    let depth = 0;
    let end = 0;
    url.replace(/(\p{Ps})|(\p{Pe})|[\P{P}/#%&*@_-]/gu, (c, open, close, i) => {
        if (open) depth += 1;
        if (!close || (depth && depth--)) end = i + c.length;
        return "";
    });

    return url.slice(0, end);
};

/**
 * Make a link from an address in text, leaving out punctuation around it.
 * @type {(text: string, prefix?: string) => RecursiveContent}
 */
const autolink = (text, prefix = "") => {
    const start = prefix ? text.search(/[^\p{Ps}\p{Pi}\p{Pf}"']/u) : 0;
    const url = trimUrl(text.slice(start));

    // Only punctuation is left of the address
    return (prefix ? /^(@|[^@]+@$)/ : /^[^/]+\/\/$/).test(url)
        ? text
        : [
              text.slice(0, start),
              dom("a", url, { href: prefix + url, ...linkAttributes }),
              text.slice(start + url.length)
          ];
};

/** @type Md2HtmlRuleSet */
const inlineRules = [
    [
        // Backslashes escape <, [, ], !, and backticks. They are only special
        // directly before one of those, where \\ is a literal backslash.
        /((?:\\\\)*)(?:\\([<[\]`!])|(?<=\\)(?=[<[\]`!]))/,
        (_, pairs, txt) => pairs.slice(pairs.length / 2) + (txt || "")
    ],
    [
        // `` code with ` inside `` or `code`
        /(``+) (.+?) \1|`(.+?)`/,
        (_, _ticks, txt, simple) => dom("code", txt || simple)
    ],
    [
        inlineRule("\\*{3}", "\\*{3}"),
        (_, txt) => dom("b", dom("i", mdInline(txt)))
    ],
    [inlineRule("\\*\\*", "\\*\\*"), (_, txt) => dom("b", mdInline(txt))],
    [inlineRule("\\*", "\\*"), (_, txt) => dom("i", mdInline(txt))],
    [inlineRule("~~", "~~"), (_, txt) => dom("s", mdInline(txt))],
    [inlineRule("~", "~"), (_, txt) => dom("u", mdInline(txt))],
    [
        // Images can be the source (to allow reuse without bloating the wiki)
        // that uses a data URL, a reference that uses the user-controlled
        // page ID, or a normal URL. When changed to HTML, references will instead
        // point to the hash of the image.
        //
        // ![alt1](data:image/png;base64,...)
        // <svg xmlns="..." width="800" height="600" viewBox="0 0 800 600"><title>alt1</title><image id="of-image-HASH" width="800" height="600" href="data:image/png;base64,..."/></svg>
        //
        // ![alt2](#page-ID)
        // <svg xmlns="..." class="of-image" width="800" height="600" viewBox="0 0 800 600"><title>alt2</title><use href="#of-image-HASH"/></svg>
        // Destinations may have balanced parentheses, like "photo (1).png"
        /!\[(.*?)\]\(([^()]+(?:\([^()]*\)[^()]*)*|.+?)\)/,
        (_, alt, src) => {
            if (src.startsWith("data:")) {
                const params = src
                    .split(";")
                    .slice(1, -1)
                    .reduce(
                        /** @type {(acc: Record<string, string>, param: string) => Record<string, string>} */ (
                            acc,
                            param
                        ) => {
                            const [key, value] = param.split("=");
                            acc[key] = value;
                            return acc;
                        },
                        {}
                    );

                if (params.id && params.width && params.height) {
                    return dom(
                        "svg",
                        [
                            dom("title", alt, {}, svgns),
                            dom(
                                "image",
                                "",
                                {
                                    id: params.id,
                                    width: params.width,
                                    height: params.height,
                                    href: src
                                },
                                svgns
                            )
                        ],
                        {
                            xmlns: svgns,
                            width: params.width,
                            height: params.height,
                            viewBox: `0 0 ${params.width} ${params.height}`
                        },
                        svgns
                    );
                }
            }

            if (src.startsWith("#")) {
                const id = findId(src.slice(1));
                const elImage =
                    id != null && querySelector("svg image", getArticle(id));

                if (elImage) {
                    const width = getAttribute(elImage, "width");
                    const height = getAttribute(elImage, "height");
                    const id = getAttribute(elImage, "id");

                    if (width && height && id) {
                        return dom(
                            "svg",
                            [
                                dom("title", alt, {}, svgns),
                                dom("use", "", { href: `#${id}` }, svgns)
                            ],
                            {
                                xmlns: svgns,
                                class: "of-image",
                                width,
                                height,
                                viewBox: `0 0 ${width} ${height}`
                            },
                            svgns
                        );
                    }
                }
            }

            return dom("img", "", { src, alt, title: alt });
        }
    ],
    [
        /\[\[(.*?)(\|.*?)?\]\]/,
        (_, dest, label) =>
            mdLink(label ? label.substring(1) : dest, {
                // Without letters or digits, the main page would open
                href: "#" + (name2Id(dest) || dest)
            })
    ],
    [
        inlineRule("\\[", "\\]\\(([^()]+(?:\\([^()]*\\)[^()]*)*|.+?)\\)"),
        (_, txt, _ticks, _plain, href) =>
            mdLink(txt, {
                // Keep the address when no page matches. Decoding it again on
                // every edit could turn it into something else.
                href: href.startsWith("#")
                    ? "#" + (findId(href.slice(1)) ?? href.slice(1))
                    : href,
                ...(href.startsWith("#") ? {} : linkAttributes),
                ...(href.startsWith("data:") ? { download: txt } : {})
            })
    ],
    // A backslash ends addresses, because it can be an escape. Links and images
    // directly after the slashes are not part of an address, but [::1] is.
    [
        /(?<!\=["'])https?\:\/\/(?!!?\[(\[|[^\]]*\]+\())[^\s`\\]+/i,
        (url) => autolink(url)
    ],
    [
        // Only try at the start of a word to stay fast with embedded files.
        // Words with :// or www. before the @ are other addresses, like
        // ssh://user@host. Text up to a colon or slash, and from the start of
        // another address or image, is not part of the email address. Neither
        // is formatting before the @.
        /(?<![^\s<>[\]`\\])(?![^\s<>[\]`\\@]*(?::\/\/|\bwww\.))([^\s<>[\]`\\@*~]*[:/]|)([^\s<>[\]`\\@:/*~]+@(?:(?!\b\w+:\/\/|!\[)[^\s<>[\]`\\])+)/i,
        (_, before, email) => [before, autolink(email, "mailto:")]
    ]
];

/**
 * Convert inline Markdown to HTML elements.
 * This is difficult to type correctly.
 * @type {(str: string) => RecursiveContent}
 */
const mdInline = (str) =>
    /** @type {any} */ (processRules)(str.trim(), inlineRules, 1);

/** @type {Md2HtmlRuleSet} */
const blockRules = [
    [/^ *-{3,} *$/m, () => ["\n", dom("hr"), "\n\n\n"]],
    [
        // The closing fence is the same length as the opening one
        /^(`{3,})([^\n`]*)\n(([^\n]*\n)+?)\1$/m,
        (_, _fence, lang, code) => [
            dom(
                "pre",
                dom("code", code, lang ? { class: `language-${lang}` } : {})
            ),
            "\n\n"
        ]
    ],
    [
        /^>( [^\n]+)?(\n>( [^\n]+)?)*$/m,
        (txt) => [
            "\n",
            dom("blockquote", ["\n\n", md2Dom(txt.replace(/^> ?/gm, ""))]),
            "\n\n"
        ]
    ],
    [
        /^(#{1,6})([^\n]+)$/m,
        (_, h, txt) => ["\n", dom("h" + h.length, mdInline(txt)), "\n\n"]
    ],
    [
        /^( *(\d+\.|[-*+]) +[^\n]+(\n *(\d+\.|[-*+]) +[^\n]+)*)$/m,
        (all) => {
            /**
             * Convert the list item and handle task lists
             * @type {(content: string) => RecursiveContent}
             */
            const listItem = (content) => {
                const taskMatch = content.match(/^\[([ xX])\] (.+)$/);
                return taskMatch
                    ? [
                          dom("input", "", {
                              type: "checkbox",
                              ...(taskMatch[1] !== " " ? { checked: "" } : {})
                          }),
                          " ",
                          mdInline(taskMatch[2].trim())
                      ]
                    : mdInline(content);
            };

            /**
             * @typedef {[number, string, (string | Element)[]]} ListItem
             */

            /**
             * Map all lines to an array of [indentSize, listType, content]
             * @type {ListItem[]}
             */
            const lines = all
                .split("\n")
                // Map lines to [fullMatch, indent, listStyle, content]
                .map(
                    (line) =>
                        line.match(/^( *)((?:\d+\.|[-*+]) +)(.+)$/) || [
                            "",
                            "",
                            "",
                            line
                        ]
                )
                // Now change to [indentSize, listType, listDomNode]. Only the
                // leading spaces nest; the marker's width does not, so "10."
                // stays level with "9."
                .map(([_, indent, listStyle, content]) => [
                    indent.length,
                    listStyle.match(/\d/) ? "ol" : "ul",
                    [dom("li", listItem(content.trim())), "\n"]
                ]);

            /** @type {() => RecursiveContent} */
            const makeList = () => {
                const [indent, type] = lines[0];
                /** @type {RecursiveContent} */
                const content = ["\n"];

                while (lines.length && lines[0][0] >= indent) {
                    if (lines[0][1] === type && lines[0][0] === indent) {
                        content.push(
                            /** @type {ListItem} */ (lines.shift())[2]
                        );
                    } else if (lines[0][0] > indent) {
                        content.push(makeList());
                    } else {
                        break; // Different type of list
                    }
                }

                return [dom(type, content), "\n"];
            };

            /** @type {RecursiveContentArray} */
            const lists = [];

            while (lines.length) {
                lists.push(makeList());
            }

            return [lists, "\n"];
        }
    ],
    [
        // Tables
        /^\|[^\n]+\| *(\n\|[^\n]+\| *)+$/m,
        (all) => {
            /**
             * Split and process single lines of the table
             * @type {(line: string) => string[]}
             */
            const splitter = (line) => {
                /** @type {string[]} */
                const kept = [];

                return (
                    line
                        .trim()
                        .slice(1, -1)
                        .trim()
                        // Set aside \|, other escapes, code and [[page|label]]
                        .replace(
                            /\\+\||\\[\\<[\]`!]|(``+) (?:(?!\1).)+\1|`[^`]+`|\[\[[^\]|]*\|[^\]|]*\]\]/g,
                            (match) => {
                                kept.push(match.replace(/^(\\*)\\\|$/, "$1|"));
                                return "\0";
                            }
                        )
                        .split(/ *\| */)
                        .map((cell) =>
                            cell.replace(/\0/g, () => kept.shift() || "")
                        )
                );
            };
            const lines = all.trim().split("\n");
            const alignments = splitter(lines[1]).map((align) =>
                align.endsWith(":")
                    ? align.startsWith(":")
                        ? "center"
                        : "right"
                    : "left"
            );
            const headers = splitter(lines[0]);
            const rows = lines.slice(2).map((line) => splitter(line));

            /**
             * Make a row with a set of cells
             * @type {(tag: string, cells: string[]) => Element}
             */
            const domRow = (tag, cells) =>
                dom(
                    "tr",
                    cells.map((cell, i) =>
                        dom(tag, mdInline(cell), {
                            align: alignments[i] || "left"
                        })
                    )
                );

            return [
                dom("table", [
                    "\n",
                    dom("thead", ["\n", domRow("th", headers), "\n"]),
                    "\n",
                    dom("tbody", [
                        "\n",
                        rows.map((cells) => [domRow("td", cells), "\n"])
                    ]),
                    "\n"
                ]),
                "\n\n"
            ];
        }
    ],
    // Match custom elements and copy verbatim
    [
        /^<([a-z][a-z0-9]*(-[a-z0-9]+)+)( [^>]*)?>.*?<\/\1> *$/ims,
        (match) => {
            const e = dom("div");
            e.innerHTML = match;

            return [/** @type {Element} */ (e.firstChild), "\n\n"];
        }
    ],
    [
        /^([^\n]+(\n[^\n]+)*)$/m,
        (all) => [
            dom(
                "p",
                all
                    .split("\n")
                    .flatMap((item, i) => [
                        ...(i ? [dom("br"), "\n"] : []),
                        mdInline(item)
                    ])
            ),
            "\n\n"
        ]
    ]
];

/**
 * Convert Markdown to DOM nodes
 * @type {(str: string) => RecursiveContent}
 */
const md2Dom = (str) => processRules(`\n${str}\n`, blockRules);

/**
 * Convert Markdown to HTML. Include newlines for better git support.
 * @type {(str: string) => string}
 */
const md2Html = (str) => `\n${dom("div", md2Dom(str)).innerHTML.trim()}\n`;

/**
 * @typedef {(add: (str: string, isBlock?: boolean) => void, currentNode: HTMLElement) => void} Html2MdRuleHandler
 */

/**
 * @typedef {[RegExp, Html2MdRuleHandler][]} Html2MdRuleSet
 */

/**
 * Wrap content with a mark, keeping surrounding whitespace outside of it.
 * @type {(mark: string) => Html2MdRuleHandler}
 */
const wrapWith = (mark) => (add, currentNode) =>
    add(
        html2Md(currentNode).replace(
            /^(\s*)(\S.*?)(\s*)$/s,
            `$1${mark}$2${mark}$3`
        )
    );

/**
 * Headings, list items, table cells and link labels can't have newlines.
 * @type {(md: string) => string}
 */
const oneLine = (md) => md.replace(/(?<!\s)\s*(?!.)\s+/g, " ");

/**
 * Encode control characters and line breaks, which could start a new block.
 * Encode parentheses and backticks when the address would end early or start
 * inline code.
 * @type {(url: string | null) => string}
 */
const mdUrl = (url) =>
    (url || "").replace(
        /^[^()`]+(\([^()`]*\)[^()`]*)*$/.test(url || "")
            ? /[\0-\x1f\u2028\u2029]/g
            : /[\0-\x1f\u2028\u2029()`]/g,
        encodeChar
    );

/**
 * Check if a link can be written as [[id|text]], which text could end early.
 * @type {(href: string | null, text: string) => boolean}
 */
const isPageLink = (href, text) =>
    !!href?.[1] && href === "#" + name2Id(href) && !/\](\0?\]|$)/.test(text);

/**
 * Image texts have no escapes, so change line breaks to spaces and separate or
 * replace what would end the text. In a label, that is any closing bracket or
 * backtick. In a page link, it is only what ends the text or the page link.
 * @type {(el: Element, text?: string | null) => string}
 */
const mdAlt = (el, text) => {
    const link = el.closest("a");
    return oneLine(text || "").replace(
        !link
            ? /(?<=\])(?=\()/g
            : isPageLink(getAttribute(link, "href"), link.textContent)
              ? /(?<=\])(?=[(\]]|$)/g
              : /[\]`]/g,
        " "
    );
};

/**
 * Make backticks that are longer than any in the content.
 * @type {(content: string, min: number) => string}
 */
const fenceFor = (content, min) =>
    "`".repeat(
        Math.max(
            min,
            ...(content.match(/`+/g) || []).map((run) => run.length + 1)
        )
    );

/**
 * Convert HTML to Markdown. Must convert everything md2Dom supports.
 * @type {Html2MdRuleSet}
 */
const html2MdConversions = [
    [/^HR$/, (add) => add("\n---\n\n\n", true)],
    [/^(B|STRONG)$/, wrapWith("**")],
    [/^(I|EM)$/, wrapWith("*")],
    [/^(S|DEL)$/, wrapWith("~~")],
    [/^U$/, wrapWith("~")],
    [
        /^(CODE|TT)$/,
        (add, currentNode) => {
            const code = currentNode.textContent.replace(/\s+/g, " ");
            const fence = fenceFor(code, 1);
            const space = fence[1] ? " " : "";

            if (code) add(fence + space + code + space + fence);
        }
    ],
    [
        /^A$/,
        (add, currentNode) => {
            const href = getAttribute(currentNode, "href");
            const text = oneLine(html2Md(currentNode));

            const id = href?.match(/^#([^]*)/)?.[1];

            if (!href || !text) {
                add(text);
            } else if (id && id === name2Id(text) && !/[|\]]/.test(text)) {
                add(`[[${text}]]`);
            } else if (isPageLink(href, text)) {
                add(`[[${id}|${text}]]`);
            } else {
                // Autolinks continue until whitespace, without punctuation at
                // the end. They have no escapes. Markdown for other elements
                // would become part of the address.
                const plain = currentNode.textContent;
                const auto = dom(
                    "a",
                    processRules(plain, inlineRules, true)
                ).firstElementChild;
                let after = "";
                /** @type {any} */
                let next = currentNode;

                while (
                    (next = next.nextSibling) &&
                    next.nodeName !== "BR" &&
                    !/\w|\s/.test(after)
                ) {
                    after += next.data ?? "x"; // Only text has data
                }

                add(
                    auto?.textContent === plain &&
                        getAttribute(auto, "href") === href &&
                        /(^|\s)([^\P{Ps}[]|[\p{Pi}\p{Pf}"'])*\[?$/u.test(
                            currentNode.previousSibling?.textContent || ""
                        ) &&
                        trimUrl(plain + after.split(/\s/)[0]) === plain
                        ? plain
                        : `[${text}](${mdUrl(href)})`
                );
            }
        }
    ],
    [
        /^IMG$/,
        (add, currentNode) =>
            add(
                `![${mdAlt(currentNode, getAttribute(currentNode, "alt"))}](${mdUrl(getAttribute(currentNode, "src"))})`
            )
    ],
    [
        /^PRE$/,
        (add, currentNode) => {
            const codeTarget =
                querySelector("code", currentNode) || currentNode;
            // The editor changes carriage returns to newlines
            const codeContent = codeTarget.textContent.replace(/\r\n?/g, "\n");
            const lang =
                codeTarget.className.match(/language-([^\s`]+)/)?.[1] || "";
            const fence = fenceFor(codeContent, 3);
            add(
                `${fence}${lang}\n${codeContent.replace(/\n?$/, "\n")}${fence}\n\n`,
                true
            );
        }
    ],
    [
        /^H[1-6]$/,
        (add, currentNode) =>
            add(
                `\n${"#".repeat(parseInt(currentNode.tagName[1]))} ${oneLine(html2Md(currentNode, true))}\n\n`,
                true
            )
    ],
    [
        /^(UL|OL)$/,
        (add, currentNode) => {
            let parent = currentNode.parentElement;
            let indent = "";
            let tail = "\n\n";
            while (parent?.tagName.match(/^(UL|OL)$/)) {
                indent += "  ";
                parent = parent.parentElement;
                tail = "\n";
            }
            add(
                indent +
                    html2Md(currentNode, true)
                        .trimEnd()
                        .replace(/\n/g, "\n" + indent) +
                    tail,
                true
            );
        }
    ],
    [
        /^LI$/,
        (add, currentNode) => {
            const parent = /** @type {Element} */ (currentNode.parentElement);
            const prefix =
                parent.tagName === "OL"
                    ? `${[...parent.children].filter((node) => node.tagName === "LI").indexOf(currentNode) + 1}. `
                    : "- ";
            // Escape text that looks like a checkbox
            const content = oneLine(html2Md(currentNode, true)).replace(
                /^(?=\[[ x]\] )/i,
                querySelector("input", currentNode) ? "" : "\\"
            );

            add(`${prefix}${content}\n`, true);
        }
    ],
    [
        // Only allowed inside of a list item
        /^INPUT$/,
        (add, currentNode) =>
            add(
                /** @type {HTMLInputElement} */ (currentNode).checked
                    ? "[x]"
                    : "[ ]"
            )
    ],
    [
        /^BLOCKQUOTE$/,
        (add, currentNode) =>
            add(
                `${html2Md(currentNode, true)
                    .split("\n")
                    .map((line) => (line ? "> " : ">") + line)
                    .join("\n")}\n\n`,
                true
            )
    ],
    [/^BR$/, (add, currentNode) => add("\n", true)],
    [
        /^(P|DIV)$/,
        (add, currentNode) => add(html2Md(currentNode, true) + "\n\n", true)
    ],
    [
        /^TABLE$/,
        (add, currentNode) => {
            /**
             * [0] is maximum content length
             * [1] is alignment (string)
             * [2] is alignment length (left = 4, center = 6, right = 5)
             * [3] is the divider row text (---, :---, :---:, ---:)
             * @typedef {[number, string, number, string]} ColInfo
             */

            /** @type {ColInfo[]} */
            const colDef = [];

            /** @typedef {string[]} RowInfo */

            /** @type {RowInfo[]} */
            const rows = [...querySelectorAll("tr", currentNode)].map((row) =>
                [...querySelectorAll("td, th", row)].map((cell, i) => {
                    // Escape | except in escapes, code and [[page|label]]
                    const content = oneLine(html2Md(cell, true)).replace(
                        /(\\[\\<[\]`!]|(``+) (?:(?!\2).)+\2|`[^`]+`|\[\[[^\]|]*\|[^\]|]*\]\])|\|/g,
                        (_, keep) => keep || "\\|"
                    );
                    const def = colDef[i] || [3, "left"];
                    def[0] = Math.max(def[0], content.length);
                    def[1] = getAttribute(cell, "align") || def[1];
                    colDef[i] = def;
                    return content;
                })
            );

            /** @type {(row: RowInfo) => string} */
            const showRow = (row) =>
                `| ${row
                    .map((cell, i) => {
                        const len = cell.length;
                        const [want, , align] = colDef[i];
                        const gapLeft =
                            align > 5
                                ? Math.floor((want - len) / 2)
                                : align > 4
                                  ? want - len
                                  : 0;
                        return cell.padStart(len + gapLeft).padEnd(want);
                    })
                    .join(" | ")} |\n`;

            // Increase minimum width for 3 hyphens and necessary colons
            for (const def of colDef) {
                def[2] = def[1].length;
                def[0] = Math.max(def[0], def[2] - 1);
                def[3] = "-".repeat(def[0]);
                if (def[2] > 5) {
                    def[3] = ":" + def[3].slice(1);
                }
                if (def[2] > 4) {
                    def[3] = def[3].slice(0, -1) + ":";
                }
            }

            if (!rows.length) return;

            let result = showRow(/** @type {RowInfo} */ (rows.shift()));
            result += `| ${colDef.map((def) => def[3]).join(" | ")} |\n`;

            for (const row of rows) {
                result += showRow(row);
            }

            add(result + "\n", true);
        }
    ],
    [
        // SVG elements are in lowercase, hence "svg" and "/i" just in case
        /^svg$/i,
        (add, currentNode) => {
            const use = querySelector("use", currentNode);
            const title = mdAlt(
                currentNode,
                querySelector("title", currentNode)?.textContent
            );

            if (use) {
                const imageId = (getAttribute(use, "href") || "").slice(1);
                const article =
                    imageId &&
                    querySelector(
                        `article:has(svg image#${cssEscape(imageId)})`
                    );

                // Keep the reference even when the image's page was deleted
                add(
                    `![${title}](${mdUrl("#" + (article ? article.id : imageId))})`
                );
            } else {
                const image = querySelector("image", currentNode);

                if (image) {
                    add(`![${title}](${mdUrl(getAttribute(image, "href"))})`);
                }
            }
        }
    ],
    // Preserve all custom elements
    [
        /-/,
        (add, currentNode) => {
            // Not all browsers escape < and > in attributes, where a closing
            // tag would end the element early. XPath finds the attributes even
            // when inputs replace the properties of their form.
            const copy = inertDoc.importNode(currentNode, true);
            const attrs = inertDoc.evaluate(
                "descendant-or-self::*/@*",
                copy,
                null,
                7
            );

            for (let i = 0; i < attrs.snapshotLength; i += 1) {
                const attr = /** @type {Attr} */ (attrs.snapshotItem(i));
                attr.value = attr.value
                    .replace(/</g, "\ufffe")
                    .replace(/>/g, "\uffff");
            }

            add(
                copy.outerHTML
                    .replace(/\ufffe/g, "&lt;")
                    .replace(/\uffff/g, "&gt;") + "\n\n",
                true
            );
        }
    ],
    // Strip away all unknown tags but keep their content
    [/.*/, (add, currentNode) => add(html2Md(currentNode))]
];

/**
 * Fill elements that have data-of-transclude. "selector" copies the source's
 * HTML and "selector@attr" copies one attribute, removing it when the source
 * lacks it. Clearing empties whichever one is copied. The chain lists sources
 * being copied, which stops content from including itself. Nodes are cloned,
 * because reading their HTML again in another element could turn text into code.
 * @type {(root?: HTMLElement, clear?: boolean, chain?: Element[]) => void}
 */
const transclude = (root, clear, chain = []) =>
    querySelectorAll("[data-of-transclude]", root).forEach((el) => {
        const [selector, attr] = /** @type {string} */ (
            el.dataset.ofTransclude
        ).split("@");
        let source;

        try {
            source = clear ? null : querySelector(selector);
        } catch {} // An invalid selector matches nothing

        if (attr) {
            const value = source?.getAttribute(attr);
            value == null
                ? el.removeAttribute(attr)
                : el.setAttribute(attr, value);
        } else if (source && !source.contains(el) && !chain.includes(source)) {
            copyRange.selectNodeContents(source);
            el.replaceChildren(copyRange.cloneContents());
            transclude(el, false, [...chain, source]);
        } else {
            el.innerHTML = "";
        }
    });

/**
 * Text from the page has a NUL before each character that could need escaping,
 * which tells it apart from Markdown. Escape text that would become a custom
 * element, code block or link, then remove the marks.
 * @type {(md: string) => string}
 */
const escapeMarked = (md) =>
    md
        .replace(/((?:\0\\)+)(?=\0?[<[\]`!])/g, "$1$1")
        .replace(
            /^([ >]*)\0(?=<[a-z][a-z0-9]*-)|\0(?=`|!\0?\[|\[\0?\[|\]\(|\[(?:.*[^\0])?\]\()/gim,
            "$1\\"
        )
        .replace(/\0/g, "");

/**
 * Convert HTML back to Markdown.
 * When inBlock is truthy, trim the markdown.
 * @type {(el: HTMLElement, inBlock?: boolean) => string}
 */
const html2Md = (el, inBlock) => {
    let trimFront = inBlock;
    let md = "";

    // Clear transcluded content to prevent confusion when editing
    transclude(el, true);
    const treeWalker = doc.createTreeWalker(
        el,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
    );
    /**
     * Adds content to the output buffer.
     * @type {(text: string, isBlock?: boolean) => void}
     */
    const add = (text, isBlock) => {
        if (trimFront && !isBlock) {
            text = text.trimStart();

            if (text.length) {
                trimFront = false;
            }
        }

        // Blocks after text need a blank line. Line breaks do not, and lists
        // only need to start on their own line.
        if (
            isBlock &&
            text !== "\n" &&
            md.trim() &&
            !(/^ *[-\d]/.test(text) ? /\n$/ : /\n\n$/).test(md)
        ) {
            md = md.trimEnd() + "\n\n";
        }

        md += text;

        if (isBlock) {
            trimFront = true;
        }
    };
    let currentNode = treeWalker.nextNode();

    while (currentNode) {
        if (currentNode.nodeType === Node.TEXT_NODE) {
            add(
                // Mark characters that could need escaping, see escapeMarked
                /** @type {string} */ (currentNode.textContent)
                    .replace(/\s+/g, " ")
                    .replace(/[\\<[\]`!]/g, "\0$&")
            );
            currentNode = treeWalker.nextNode();
        } else {
            for (const [regex, handler] of html2MdConversions) {
                if (
                    regex.test(/** @type {HTMLElement} */ (currentNode).tagName)
                ) {
                    handler(add, /** @type {HTMLElement} */ (currentNode));
                    break;
                }
            }

            currentNode = treeWalker.nextSibling();
        }
    }

    // Tidy whitespace, except inside code blocks and custom elements. Splitting
    // results in repeating sets of [tidy, verbatim, fence, element name].
    return inBlock
        ? escapeMarked(
              md
                  .trim()
                  .split(
                      /^((?:> ?)*(?:(`{3,})[^\n`]*\n[^]*?\n(?:> ?)*\2|<([a-z]\w*-[\w-]+)[^]*?<\/\3>)$)/im
                  )
                  .map((part, i) =>
                      i % 4 > 1
                          ? ""
                          : i % 4
                            ? part
                            : part
                                  // collapse whitespace at the end of a line but not newlines
                                  .replace(/(?<![^\S\n])[^\S\n]+\n/g, "\n")
                                  .replace(/(\n{3})\n+/g, "$1")
                  )
                  .join("")
          )
        : md;
};

/**
 * Remove characters that are special in Markdown labels.
 * @type {(label: string) => string}
 */
const plainLabel = (label) => label.replace(/[\s<>[\]\\`|]+/g, " ").trim();

/**
 * Check the address the browser would use against the allowed schemes. SVG is
 * only for images, where the browser does not run scripts in it.
 * @type {(url: string, isImage?: boolean) => boolean}
 */
const isSafeUrl = (url, isImage) => {
    try {
        const { protocol, href } = new URL(url, "https://omniflux.wiki/");
        return (
            /^(https?|mailto|tel):$/.test(protocol) ||
            /^data:image\/(avif|bmp|gif|jpe?g|png|webp|x-icon)[;,]/i.test(
                href
            ) ||
            (!!isImage && /^data:image\/svg\+xml[;,]/i.test(href))
        );
    } catch {
        return false;
    }
};

/**
 * Render Markdown without running it and list every element that has something
 * other than what converting a paste can make.
 * @type {(md: string) => string[]}
 */
const findUnsafe = (md) => {
    const div = dom("div");
    const again = dom("div");
    div.innerHTML = md2Html(md);
    // Editing the page later must not change this
    again.innerHTML = md2Html(html2Md(div, true));

    return [div, again]
        .flatMap((root) => [...querySelectorAll("*", root)])
        .filter(
            (el) =>
                !/^(a|b|blockquote|br|code|h[1-6]|hr|i|image|img|input|li|ol|p|pre|s|svg|table|tbody|td|th|thead|title|tr|u|ul|use)$/i.test(
                    el.tagName
                ) ||
                [...el.attributes].some(({ name, value }) =>
                    name === "href" || name === "src"
                        ? !isSafeUrl(value, /^(img|image)$/i.test(el.tagName))
                        : name === "id"
                          ? !/^of-image-\w+$/.test(value)
                          : name === "class"
                            ? !/^(language-\S+|of-image)$/.test(value)
                            : name === "type"
                              ? value !== "checkbox"
                              : !/^(align|alt|checked|download|height|rel|target|title|viewBox|width|xmlns)$/.test(
                                    name
                                )
                )
        )
        .map((el) => /** @type {Element} */ (el.cloneNode(false)).outerHTML);
};

/**
 * The last check for pasted Markdown. Render the whole page as it would be
 * after pasting, since what is around the cursor matters too. If that adds
 * anything unsafe, use the plain text instead, or nothing if all else fails.
 * @type {(markdown: string, text: string) => string}
 */
const safePaste = (markdown, text) => {
    const { value, selectionStart, selectionEnd } = inputEl;
    const before = value.slice(0, selectionStart || 0);
    const after = value.slice(selectionEnd || 0);
    const existing = findUnsafe(before + after);

    return (
        [
            markdown,
            html2Md(
                dom("div", [
                    dom(
                        "p",
                        text.split("\n").map((line) => [line, dom("br")])
                    )
                ]),
                true
            ),
            html2Md(dom("div", [dom("pre", text)]), true)
        ]
            // Blocks need a blank line around them
            .map((md) =>
                /\n\n|^(```|[#>|])/m.test(md)
                    ? (!before || before.endsWith("\n\n")
                          ? ""
                          : before.endsWith("\n")
                            ? "\n"
                            : "\n\n") +
                      md +
                      (after && after[0] !== "\n" ? "\n\n" : "")
                    : md
            )
            .find((md) => {
                const known = [...existing];

                return findUnsafe(before + md + after).every((el) => {
                    const i = known.indexOf(el);
                    known.splice(i, 1);
                    return i >= 0;
                });
            }) || ""
    );
};

/**
 * A few functions that bind to element events and that are reused.
 */
const editPage = () => {
    hashEl.textContent = "#" + currentId;

    if (currentArticleEl) {
        // Convert a copy because html2Md clears transclusions
        let v = html2Md(
            /** @type {HTMLElement} */ (currentArticleEl.cloneNode(true)),
            true
        );

        // position cursor after the content that is above the viewport
        const div = dom("div");

        for (const el of currentArticleEl.children) {
            if (el.getBoundingClientRect().bottom < 0) {
                div.innerHTML += el.outerHTML;
            }
        }

        let spot = html2Md(div, true).length;

        while (spot && v[spot] === "\n") {
            spot += 1;
        }

        inputEl.value = v;
        inputEl.setSelectionRange(spot, spot);
    } else {
        inputEl.value = `# ${id2Name(currentId)}\n\n`;
    }

    initialMarkdown = inputEl.value;
    editing = true;
    setFlag("edit", true);
    inputEl.focus();
};

const onLoad = () => {
    const hash = location.hash.slice(1);
    const id = findId(hash) ?? decodeId(hash);

    // The CSS only shows a page when the address has its exact ID
    if (getArticle(id) && id !== hash && id !== decodeId(hash)) {
        location.replace("#" + id);
        return;
    }

    if (hasDraft()) {
        if (id === currentId) return;

        if (!confirm("Discard changes?")) {
            location.hash = currentId;
            return;
        }
    }

    if (editing) {
        editing = false;
        setFlag("edit");
    }

    /** @type {HTMLInputElement} */ (
        querySelector("#of-sidebar-toggle")
    ).checked = false;
    currentId = id;
    currentArticleEl = getArticle(currentId);
    const usedBy = [
        currentId,
        querySelector("image[id]", currentArticleEl)?.getAttribute("id")
    ]
        .filter((x) => x != null) // Do not use !==
        .map((x) => `[href="#${cssEscape(x)}"]`)
        .join(",");
    const backLinks = [...querySelectorAll(`article:has(${usedBy})`)];
    querySelector(".of-backlinks").innerHTML = backLinks.length
        ? articleList(backLinks)
        : "No pages link here.";

    if (!currentArticleEl) editPage();
};

const doneEditing = () => {
    hashEl.innerHTML = "";
    editing = false;
    setFlag("edit");

    // Handle pressing "Cancel" instead of creating a new page
    if (!currentArticleEl) location.hash = "";
};

const cancelEditing = () => {
    if (!hasDraft() || confirm("Discard changes?")) {
        doneEditing();
    } else {
        inputEl.focus();
    }
};

/** @type {(articles: HTMLElement[]) => string} */
const articleList = (articles) => {
    const p = dom("p");
    articles
        .map(
            (article) =>
                /** @type {[string, string]} */ ([
                    articleTitle(article),
                    article.id
                ])
        )
        .sort(sortArticleList)
        .forEach(([title, id], i) => {
            if (i) p.append(dom("br"), "\n");
            p.append(dom("a", title, { href: `#${id}` }));
        });

    return `\n${p.outerHTML}\n`;
};

const updateBrokenLinks = () => {
    const brokenLinks = [...querySelectorAll("article a[href^='#']")].filter(
        (a) =>
            findId(/** @type {string} */ (a.getAttribute("href")).slice(1)) ==
            null
    );
    querySelector(".of-broken").innerHTML = linksToArticles(brokenLinks)
        .sort(sortArticleList)
        .map(
            ([title, id, links]) =>
                `<div>${dom("a", title, { href: `#${id}` }).outerHTML}<ul><li>${links.map((link) => link.outerHTML).join("</li><li>")}</li></ul></div>`
        )
        .join("\n");
    setFlag("broken", brokenLinks.length > 0);
};

// Update everything after content is changed and saved.
const solidifyState = () => {
    transclude();
    querySelector(".of-index").innerHTML = articleList([
        ...querySelectorAll("article")
    ]);
    updateBrokenLinks();
    setFlag("dirty", true);
    revision += 1;

    if (autosaveFile) {
        queueSave(autosaveAction);
    }

    if (autoput) {
        queueSave(autoputAction);
    }
};

const saveEdits = () => {
    const mdValue = inputEl.value;

    if (!currentArticleEl) {
        // When creating a new element, change the hash so the browser's :target
        // selector will show the new page after it's added to the DOM. It does
        // not find the element otherwise. This line is also necessary to show
        // something useful after deleting a page.
        location.hash = "";
        currentArticleEl = newArticle(currentId);
    }

    // The index page can be emptied but not deleted
    if (mdValue.length || !currentId) {
        currentArticleEl.innerHTML = md2Html(mdValue);
    } else {
        // Delete the article
        currentArticleEl.remove();
        currentId = "";
    }

    location.hash = "#" + currentId;
    doneEditing();
    solidifyState();
};

/** @type {(props: object, callback: (file: File) => void) => void} */
const askForFile = (props, callback) => {
    const fileInput = /** @type {HTMLInputElement} */ (
        doc.adoptNode(dom("input", "", props))
    );
    on(fileInput, "change", () => {
        const file = /** @type {FileList} */ (fileInput.files)[0];

        if (file) {
            callback(file);
        }
    });
    fileInput.click();
};

/** @type {(name: string) => string} */
const filenameToNewId = (name) => {
    if (getArticle(name)) {
        const [base, ext = ""] = name.split(/(\.[^.]+$)/);
        let i = 1;
        do {
            name = `${base}-${i}${ext}`;
            i += 1;
        } while (getArticle(name));
    }

    return name;
};

/** @type {(id?: string) => HTMLElement} */
const newArticle = (id) => {
    const el = dom("article", "", id ? { id } : { class: "index" });
    articlesEl.append(el);
    return el;
};

/** @type {(name: string, dataUrl: string, isImage?: boolean) => void} */
const saveFile = (name, dataUrl, isImage) => {
    const id = filenameToNewId(name);
    const el = newArticle(id);

    // Convert from HTML so the name is escaped
    el.innerHTML = md2Html(
        html2Md(
            dom("div", [
                dom("h1", `${isImage ? "🖼" : "🖫"} ${name}`),
                isImage
                    ? dom("img", "", {
                          alt: plainLabel(name),
                          src: dataUrl
                      })
                    : dom("a", name, { href: dataUrl })
            ]),
            true
        )
    );
    location.hash = "#" + id;
    solidifyState();
};

// Upload when asked to, even with automatic uploads turned off
const upload = () => {
    uploadAsked = true;
    queueSave(autoputAction);
};

const detectWebDAV = async () => {
    if (location.protocol.startsWith("http")) {
        const response = await fetch(pathname, { method: "OPTIONS" });
        if (response.headers.get("DAV")) {
            webdav = true;
            setFlag("webdav", true);
            // Find the loaded version before anything is saved
            saving = saving.then(checkServer);
        }
    }
};

const downloadWiki = () => {
    const link = dom("a", "", {
        href: URL.createObjectURL(
            new Blob([wikiContent()], { type: "text/html" })
        ),
        download: suggestedFilename()
    });
    doc.adoptNode(link).click();
    saveDone(revision);
};

// Edit - this function is used when clicking the Edit button and
// when navigating to a page that doesn't exist
on(".of-edit", "click", editPage);

// Download
on(".of-download", "click", downloadWiki);

// Enable File API-based autosaving. When active, any change will automatically
// be saved to the local filesystem, overwriting the existing file.
on(".of-autosave", "click", async () => {
    if (!win.showSaveFilePicker) {
        alert("File System Access API not supported in this browser.");
        return;
    }

    if (autosaveFile) {
        stopAutosave();
        return;
    }

    const handle = await win
        .showSaveFilePicker({
            suggestedName: suggestedFilename()
        })
        .catch(() => {});

    if (handle) {
        // Browsers empty the file when it is picked
        autosaveFile = { handle, content: "" };
        setFlag("autosave", true);
        queueSave(autosaveAction);
    }
});

// Enable WebDAV-based autosaving.
on(".of-autoput", "click", () => {
    autoput = !autoput;
    setFlag("autoput", autoput);

    if (autoput) {
        queueSave(autoputAction);
    } else if (!uploadAsked) {
        // An upload that is being sent will finish
        waitingSaves.delete(autoputAction);
    }
});

// Cancel editing
on(".of-cancel", "click", cancelEditing);

// Save edits
on(".of-apply", "click", saveEdits);

on(".of-put", "click", upload);

on(
    inputEl,
    "paste",
    /** @type {(event: ClipboardEvent) => void} */ (
        (event) => {
            const { clipboardData } = event;
            // Parse as a separate document so nothing in it loads or runs
            const div = new DOMParser().parseFromString(
                clipboardData?.getData("text/html") || "",
                "text/html"
            ).body;

            for (const el of querySelectorAll("*", div)) {
                // Clean first, so the checks use the final values. Markdown has
                // no escapes for attributes, so remove what is special in it.
                for (const attr of el.attributes) {
                    attr.value = /^(href|src)$/.test(attr.name)
                        ? attr.value
                              .replace(/[\0-\x1f]/g, "")
                              .trim()
                              .replace(/[\s()<>[\]\\`|]/g, encodeChar)
                        : plainLabel(attr.value);
                }

                const tag = el.tagName.toLowerCase();
                const url =
                    getAttribute(el, "href") ?? getAttribute(el, "src") ?? "";

                if (tag === "title") {
                    // Becomes the alternate text of SVG images
                    el.textContent = plainLabel(el.textContent);
                } else if (tag.includes("-")) {
                    // Custom elements are copied verbatim, so keep the content
                    el.replaceWith(...el.childNodes);
                } else if (tag === "a" && !isSafeUrl(url)) {
                    el.removeAttribute("href");
                } else if (/^(img|image)$/.test(tag) && !isSafeUrl(url, true)) {
                    el.replaceWith(getAttribute(el, "alt") || "");
                } else if (tag === "use" && url[0] !== "#") {
                    el.remove();
                }
            }

            // Tables can't be nested
            [...querySelectorAll("table table", div)]
                .reverse()
                .forEach((table) =>
                    table.replaceWith(
                        ...[...querySelectorAll("td, th", table)].flatMap(
                            (cell) => [...cell.childNodes, " "]
                        )
                    )
                );

            // Formatting and links can't surround blocks
            const blocks =
                ":is(p, div, pre, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, table, hr)";
            querySelectorAll(
                `:not(${blocks}, code, pre *, table *):has(${blocks})`,
                div
            ).forEach((el) => el.replaceWith(...el.childNodes));

            // Headings and tables only have inline code
            querySelectorAll(
                ":is(h1, h2, h3, h4, h5, h6, table) pre",
                div
            ).forEach((pre) => pre.replaceWith(dom("code", pre.textContent)));

            // List items can't have code blocks, so those go after the item of
            // the outermost list
            [...querySelectorAll(":is(ul, ol, li) pre", div)]
                .reverse()
                .forEach((pre) => {
                    let item = pre;

                    for (let up = pre; up !== div;) {
                        const parent = /** @type {HTMLElement} */ (
                            up.parentElement
                        );

                        if (parent.matches("ul, ol")) {
                            item = up;
                        } else if (parent.tagName === "LI") {
                            item = parent;
                        }

                        up = parent;
                    }

                    if (item !== pre) item.after(pre);
                });

            // The wiki places nested lists beside list items, not inside
            [...querySelectorAll("li > ul, li > ol", div)]
                .reverse()
                .forEach((list) => list.parentElement?.after(list));

            const markdown = html2Md(div, true);
            if (markdown) {
                event.preventDefault();
                insertTextAtCursor(
                    safePaste(
                        markdown,
                        clipboardData?.getData("text/plain") || div.textContent
                    )
                );
            } else {
                const selection = inputEl.value.substring(
                    inputEl.selectionStart ?? 0,
                    inputEl.selectionEnd ?? 0
                );
                const text = clipboardData?.getData("text/plain") || "";
                if (selection && text.match(/^https?:\/\/[^\s]+$/i)) {
                    event.preventDefault();
                    insertTextAtCursor(`[${selection || text}](${text})`);
                }
            }
        }
    )
);

on(".of-delete", "click", () => {
    if (confirm("Are you sure you want to delete this page?")) {
        inputEl.value = "";
        saveEdits();
    }
});

on(".of-rename", "click", () => {
    const newTitle = prompt("Wiki name:", doc.title);
    if (newTitle) {
        doc.title = newTitle;
        solidifyState();
    }
});

on(".of-clear", "click", () => {
    if (confirm("Are you sure you want to empty this wiki?")) {
        articlesEl.innerHTML = "";
        location.hash = "";
        currentArticleEl = newArticle();
        currentArticleEl.innerHTML = `\n<h1>OmniFlux</h1>\n\n`;
        const overviewEl = newArticle("overview");
        overviewEl.innerHTML =
            '\n<p>Edit <a href="#overview">this page</a></p>\n\n';
        querySelectorAll("style:not(.of-core),script:not(.of-core)").forEach(
            (el) => el.remove()
        );
        solidifyState();
    }
});

on(".of-change-id", "click", () => {
    if (!currentId) {
        alert("The main page can't change its ID.");
    } else {
        const newId = prompt(
            "This updates all links to this page and transclusions of it.\n\nNew page ID:",
            currentId
        );

        if (newId && newId !== currentId) {
            if (getArticle(newId)) {
                alert("A page with that ID already exists.");
            } else {
                /** @type {HTMLElement} */ (currentArticleEl).id = newId;
                querySelectorAll(`a[href="#${cssEscape(currentId)}"]`).forEach(
                    (a) => a.setAttribute("href", `#${newId}`)
                );
                // Selectors may have the ID as #id or [href="#id"], possibly
                // with escapes. An @ would end the selector.
                const link = dom("a", "", {
                    id: currentId,
                    href: `#${currentId}`
                });
                const selector = `#${cssEscape(newId).replaceAll("\\@", "\\40 ")}`;
                querySelectorAll("[data-of-transclude]").forEach((el) => {
                    el.dataset.ofTransclude = /** @type {string} */ (
                        el.dataset.ofTransclude
                    ).replace(
                        /\[href=(["'])(?:\\.|[^\\"'])*\1\]|(["'])(?:\\[^]|[^\\])*?\2|\\.|#(?:\\[\da-f]{1,6}\s?|\\.|[-\w]|[^\0-\x7f])+/gi,
                        (part) =>
                            CSS.supports(`selector(${part})`) &&
                            link.matches(part)
                                ? part[0] === "#"
                                    ? selector
                                    : `[href="${selector}"]`
                                : part
                    );
                });
                currentId = newId;
                location.hash = "#" + newId; // The ID can start with a #
                solidifyState();
            }
        }
    }
});

/**
 * Whether an element can run code, either right away or after saving and
 * opening the wiki. This includes content that the browser may read differently
 * after saving, which could hide code: elements with special content, and tags
 * in styles and attributes.
 *
 * Inputs in a form can replace its properties, like <input name="attributes">.
 * A copy without content only has the real ones.
 * @type {(el: HTMLElement, copy?: HTMLElement) => boolean}
 */
const canRunCode = (el, copy = inertDoc.importNode(el)) =>
    copy.matches(
        "script,iframe,object,embed,base,meta,template,noscript,noembed,noframes,xmp,plaintext,style[data-of-transclude]"
    ) ||
    (copy.matches("style") && /<[a-z!/]/i.test(el.innerHTML)) ||
    [...copy.attributes].some(
        ({ name, value }) =>
            /^on./.test(name) ||
            /<[a-z!/]/i.test(value) ||
            (!/^(alt|title)$/.test(name) &&
                // Browsers ignore whitespace here. SVG animations have lists.
                /(^|;)javascript:/i.test(value.replace(/[\0- ]/g, "")))
    );

// Load all articles from another copy of the wiki and replace any existing
// articles with matching IDs.
on(".of-import", "click", () => {
    askForFile({ type: "file", accept: "text/html" }, (file) => {
        const reader = new FileReader();
        reader.onload = (event) => {
            const parser = new DOMParser();
            const importedDoc = parser.parseFromString(
                /** @type {string} */ (reader.result),
                "text/html"
            );
            // Only check what is copied. That excludes OmniFlux's own script,
            // but not scripts in an article that pretend to be it.
            const count = [
                ...[
                    ...querySelectorAll(
                        "article,article *,style:not(.of-core),script:not(.of-core)",
                        importedDoc
                    )
                ].filter((el) => canRunCode(el)),
                // Comments with tags could end early after saving
                ...[...querySelectorAll("article", importedDoc)].flatMap(
                    (el) => el.outerHTML.match(/<!--((?!-->)[^])*?</g) || []
                )
            ].length;

            if (
                count &&
                !confirm(
                    `This wiki contains ${count} script${count > 1 ? "s" : ""} that can run in your wiki. Import anyway?`
                )
            ) {
                return;
            }

            querySelectorAll("article", importedDoc).forEach(
                (importedArticle) => {
                    getArticle(importedArticle.id)?.remove();
                    articlesEl.append(importedArticle);
                }
            );
            // Copy styles that are not embedded in an article
            querySelectorAll(
                "style:not(.of-core,article *)",
                importedDoc
            ).forEach((style) => {
                doc.head.appendChild(style);
            });
            // Copy scripts that are not embedded in an article
            querySelectorAll(
                "script:not(.of-core,article *)",
                importedDoc
            ).forEach((script) => {
                doc.body.appendChild(script);
            });
            doc.title = importedDoc.title;
            // The current page may have been replaced
            currentArticleEl = getArticle(currentId);
            solidifyState();
        };
        reader.readAsText(file);
    });
});

// Upload a file into the wiki
on(".of-upload", "click", () => {
    askForFile({ type: "file" }, (file) => {
        const reader = new FileReader();
        const result = () => /** @type {string} */ (reader.result);
        reader.readAsDataURL(file);
        reader.onload = () => {
            if (file.type.startsWith("image/")) {
                const img = new Image();
                img.onload = async () => {
                    // Hash reader.result to get a unique ID
                    const binary = atob(result().split(",")[1]);
                    const bytes = new Uint8Array(
                        [...binary].map((char) => char.charCodeAt(0))
                    );
                    // Browsers only have crypto.subtle on https and localhost.
                    // Use a random ID without it.
                    const hashBuffer =
                        (await crypto.subtle?.digest("SHA-256", bytes)) ??
                        crypto.getRandomValues(new Uint8Array(32));
                    const hashArray = Array.from(new Uint8Array(hashBuffer));
                    const hashHex = hashArray
                        .map((b) => b.toString(16).padStart(2, "0"))
                        .join("");
                    const id = `of-image-${hashHex}`;
                    let uri = result().split(";");
                    uri.splice(
                        1,
                        0,
                        `id=${id}`,
                        `width=${img.width}`,
                        `height=${img.height}`
                    );
                    saveFile(file.name, uri.join(";"), true);
                };
                img.onerror = () => {
                    saveFile(file.name, result());
                };
                img.src = result();
            } else {
                saveFile(file.name, result());
            }
        };
    });
});

/**
 * Text to compare, without accents on Latin and Greek letters. In other
 * scripts, marks make a different letter. Only upper case is the same for both
 * forms of the Greek sigma.
 * @type {(text: string) => string}
 */
const searchText = (text) =>
    text
        .normalize("NFD")
        .replace(/([\p{sc=Grek}\p{sc=Latn}])\p{M}+/gu, "$1")
        .normalize()
        .toUpperCase();

// Searching
on(
    ".of-search",
    "input",
    /** @type {(event: InputEvent) => void} */ (
        (event) => {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => {
                const value = searchText(
                    /** @type {HTMLInputElement} */ (event.target).value
                ).trim();

                if (!value.length) {
                    searchResultsEl.innerHTML = "";
                    return;
                }

                // Two are enough with one that is not A to Z, 0 to 9 or _
                if (
                    !/[\p{L}\p{M}\p{N}_]{3}|(?!\w\w)[\p{L}\p{M}\p{N}_]{2}/u.test(
                        value
                    )
                ) {
                    searchResultsEl.innerHTML =
                        "Not enough characters to search.";
                    return;
                }

                const matchWords = value.split(/\s+/);
                const matches = [];

                for (const article of querySelectorAll("article")) {
                    const text = searchText(article.textContent);

                    if (matchWords.every((word) => text.includes(word))) {
                        matches.push(article);

                        if (matches.length > 100) {
                            searchResultsEl.innerHTML =
                                "Too many results to show.";
                            return;
                        }
                    }
                }

                searchResultsEl.innerHTML = matches.length
                    ? articleList(matches)
                    : "No results.";
            }, 300);
        }
    )
);

// Set internal state when navigating to a new page or upon
// initial load
on(win, "hashchange", onLoad);

// Warn before leaving with changes that are not saved
on(win, "beforeunload", (event) => {
    if (hasDraft() || doc.body.classList.contains("of-dirty-flag")) {
        event.preventDefault();
    }
});
on(
    win,
    "keydown",
    /** @type {(event: KeyboardEvent) => void} */ (
        (event) => {
            const preventDefault = () => event.preventDefault();
            const key = event.key.toLowerCase();

            if (key === "escape") {
                preventDefault();

                if (editing) {
                    cancelEditing();
                } else {
                    const sidebarToggle = /** @type {HTMLInputElement} */ (
                        querySelector("#of-sidebar-toggle")
                    );
                    sidebarToggle.checked = !sidebarToggle.checked;
                }
            }

            // Require Control or Command for all following shortcuts.
            if (event.ctrlKey || event.metaKey) {
                if (key === "enter") {
                    preventDefault();

                    if (editing) {
                        saveEdits();
                    } else {
                        editPage();
                    }
                } else if (key === "s") {
                    // Saving while editing would leave out the text in the
                    // editor, because it is not applied to the page yet, and
                    // still report that the wiki was saved. That is why
                    // Ctrl-S and Ctrl-U do nothing until the edit is applied
                    // or canceled. The browser's own action is always stopped.
                    preventDefault();

                    if (!editing) {
                        downloadWiki();
                    }
                } else if (key === "u") {
                    preventDefault();

                    if (webdav && !editing) {
                        upload();
                    }
                }
            }
        }
    )
);

// Preserve checkbox state into HTML
on(
    doc,
    "change",
    /** @type {(event: InputEvent) => void} */ (
        ({ target }) => {
            // Skip the sidebar toggle
            if (
                /** @type {HTMLInputElement} */ (target)?.type === "checkbox" &&
                !(/** @type {HTMLInputElement} */ (target).id)
            ) {
                /** @type {HTMLInputElement} */ (target).toggleAttribute(
                    "checked",
                    /** @type {HTMLInputElement} */ (target).checked
                );
                solidifyState();
            }
        }
    )
);
onLoad();
updateBrokenLinks(); // of-broken-flag is intentionally not preserved during save

// Finally, show the buttons
setFlag("js", true);

// Detect WebDAV support
detectWebDAV();
