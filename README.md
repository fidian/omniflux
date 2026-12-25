# OmniFlux - Single-Page Wiki

OmniFlux is a self-contained wiki that runs from a single HTML file. It is designed to be simple, fast, and easy to deploy anywhere you can host or open an HTML file, without setting up a backend or database.

[DEMO: See it in action!](https://omniflux.wiki/)


## Features

* Everything is stored in one HTML file. Open it in your browser and start writing.
* No server, database, installation, or build step is required for normal use.
* Write pages in Markdown, including task lists, tables, wiki links, images, code fences, and email or URL autolinks.
* Save locally by downloading the current wiki, with optional browser File System Access API autosave when supported.
* Save to a server with WebDAV or HTTP `PUT` when your host supports it.
* Get asked before a save replaces changes made in another tab, program, or device, when the server or browser can tell.
* Get a warning before leaving with unsaved changes or dropping an edit that was not applied.
* Search, backlinks, broken-link detection, and a generated page index are built in.
* On wide screens the sidebar stays open beside the page; on narrow screens it slides out from a menu button.
* Uploaded files and images can be embedded directly in the wiki.
* Upload an image named `favicon.png`, `favicon.svg`, or `favicon.ico` to set the wiki's icon.
* Content transclusion copies a page, or a single attribute such as a link's address, into other places.
* CSS-based routing lets the wiki be browsed without JavaScript.
* Light and dark themes follow the operating system setting automatically.


## Design Goals

* Simplicity: Anyone should be able to use the wiki without learning server administration.
* Portability: Keeping everything in one HTML file makes the wiki easy to share, archive, and deploy.
* Lightweight: There is no plugin system, complex configuration, or unnecessary framework.
* Git-friendly output: The saved HTML includes newlines, making `git diff` useful for tracking content changes.


## Known Risk: Pasting Text You Did Not Read

Pasted plain text is treated the same as text that you type, so it may contain HTML that runs code. Nothing runs when you paste, but it does when you click Apply. For example, a "Copy" button on a web page can put this on the clipboard:

```html
<raw-html><img src=x onerror="..."></raw-html>
```

The code runs as part of your wiki. It can read and change every page, send the content to another site and, when the wiki is able to upload itself, replace the copy on the server.

This is by design, because it keeps copying Markdown and your own HTML between pages and wikis working. Read what you paste before you click Apply, and only apply Markdown that you trust.


## Known Risk: Importing a Wiki From Someone Else

"Import Pages" also copies scripts and other code. When it finds any, it tells how many and asks before copying anything. The code can do the same as pasted code, described above. The check finds the usual ways to run code but not every trick, so only import files that you trust.


## Alternatives

If you need a larger ecosystem or more customization, consider these:

* [TiddlyWiki](https://tiddlywiki.com/) - A more feature-rich single-page wiki with a plugin system and extensive customization options.
* [Feather Wiki](https://feather.wiki/) - A minimalist single-page wiki that focuses on simplicity and ease of use, but with fewer features than TiddlyWiki.

There is also a [page on the wiki](https://omniflux.wiki/#fair-comparison) that shows a fair comparison between OmniFlux and several other projects in the same space.


## Development

You need Node.js 22.22.2 or newer (an even-numbered release).

```sh
npm ci
npx playwright install
npm start      # Serve the wiki at http://localhost:5173/, saving uploads to omniflux.html
npm test       # Run the browser tests in Chromium, Firefox, and WebKit
npm run build  # Write the site and a minified, empty wiki to dist/
```

Pushing to `master` runs the tests and then deploys to [omniflux.wiki](https://omniflux.wiki/).


## How Did This Come About?

I started this wiki from [1.5KB Single-File Wiki](https://dev.to/fedia/15kb-single-file-wiki-46a1), which is where the CSS-based navigation comes from. One issue I had with that approach was that it kept two copies of each page in the HTML file, increasing the wiki size dramatically as content grew. To solve this, OmniFlux includes an HTML-to-Markdown converter, allowing the saved wiki to keep only one copy of each page. This pays for itself after adding only a few pages.

After that, the regular expressions were modified or rewritten to be more targeted, additional Markdown support was added, and features such as search, embedded files, a user-controlled overview, backlinks, broken-link detection, autosave, WebDAV upload, and page actions were added.

Oh, and tests now exist to make sure the Markdown converter works correctly, which is a nice bonus.


## License

OmniFlux is licensed under the MIT License. See the [LICENSE](LICENSE.md) file for more details.
