# Markdown MindMap Editor

A bi-directional, intuitive, lightweight **MindMap** tool and Note Editor in one. Everything is stored in one .md file. Write a text and it simultaneously becomes a mind map branch. Create a new branch and it becomes text.
Note and map stay in sync, **bi-directional**, in one ordinary .md file you own. 
Designed for desktop, smartphone, and tablet.

![Bi-directional: what you type becomes a mind map, a branch added on the map shows up in the note](images/0-bi-directional-note-and-map.gif)

## How it works

Type `## A heading` in the note and it becomes a branch. Lists and numbered lists become branches too. Or add branches right on the map.

Rename, move or delete on one side and the other side updates. Your own text around the map stays untouched.

![Branches, colours, links and headings](images/1-branches-colours-links-headings.gif)

## On your phone

The same map on Android: tap a bubble, add branches with ＋, type, swipe between note and map. The toolbar sits in two rows, long-press a bubble for its menu.

![Branches and typing on an Android phone](images/4-smartphone-android.gif)

## Install

**From Obsidian:** Settings → Community plugins → Browse → search for "Markdown Mind Map Editor" → Install → Enable.

**By hand:** copy `main.js`, `manifest.json` and `styles.css` from the latest release into `<your vault>/.obsidian/plugins/markdown-mind-map/`, restart Obsidian and switch the plugin on under Settings → Community plugins.

## Start a map

Open a note, tap the three dots ⋮ at the top right and choose **Open in MarkDown MindMap**. The note opens as a map right away.

![The three dots menu with "Open in MarkDown MindMap"](images/start-open-in-markdown-mindmap.png)

Other ways in:

- Right-click a note in the file list → **Open in MarkDown MindMap**
- Right-click a folder → **New mind map here**
- The ribbon icon on the left starts a new, empty map
- Command palette: "New blank mind map" or "Open the active note in MarkDown MindMap"

The plugin also keeps a Mermaid mindmap and an outline in the note, so other apps can read the map as well. Positions and colours are stored in a hidden comment at the end of the note.

## What you get

- Free layout: classic, right, down or star, or drag every branch where you want it
- Colours, shapes, sizes, emojis and task lists
- Bold, italic, highlights, code, links, images and formulas in bubbles
- Link a bubble to a note, or embed one map in another. If you like, the linked note gets a link back to the map
- Export as Markdown, PDF, PNG or SVG, the picture looks like the screen
- Toolbar with coloured icons and their names. "Aa" hides the names, on phones it sits in two rows
- The gear at the top right holds the rest: light or dark, save as, backup, help, settings, language
- Phone and PC: tap, drag, pinch, long-press for the menu

![Layout, linked and embedded notes](images/2-layout-linked-embedded-notes.gif)

![Light, dark and settings](images/3-light-dark-settings.gif)

## Privacy and file access

No server, no account, no tracking. The plugin itself sends nothing anywhere. Images you link from the web load like in any other note.

## Web version

The same editor runs in the browser at [markdown-mindmap.com](https://markdown-mindmap.com). Nothing to install, your maps stay on your device. Perfect to work on your office computer. 
![Note and map side by side](images/note-and-map.png)

## All functions at a glance

This map shows every function, and it was made with the plugin itself. A few that make the biggest difference:

- **Embed maps in each other.** Embed one map into another and both notes share their branches. Add a branch on one side and it shows up in the other note too. Untick it and each note keeps only its own branches again.
- **Link bubbles to notes.** A bubble can point to any note in your vault. Tap it to open the note in a new tab or beside the map. If you like, the linked note gets a link back to the map.
- **Cross-links.** Connect two bubbles anywhere on the map with a dashed line, across branches.
- **A note for each bubble.** Keep longer thoughts behind a bubble without cluttering the map.
- **Share and export.** Save as Markdown, PDF, PNG or SVG, or send the whole map as one link.

![All functions of Markdown Mind Map Editor as a mind map](images/functions-mind-map.png)

## About

As software developer, media designer, filmmaker and photographer I am a creative person whose thoughts rarely run in a straight line. Over the years I tried many mind map tools, but none of them really fit the way I think. So I built my own. It was a long process of developing using it myself and improving the tool.
I'm happy to share it with you! 

Alexander Gladski, [studiokomplex.com](https://www.studiokomplex.com)
Non-linear thinking creative.
With background in design, film and photography. 
Now focusing on software and AI tools development for creative people.

## Development

```
npm ci
npm run build
node test/selftest.mjs
node test/gesturetest.mjs
```

## License

[PolyForm Noncommercial 1.0.0](LICENSE) with one additional permission: free for personal use, study, non-profit organisations and for companies using it internally, including their employees at work. You may not sell it, resell it or offer it as a paid product or service. For anything else, write to me via [studiokomplex.com](https://www.studiokomplex.com). At work, the web version is often the easier choice: it runs in any browser, nothing to install, your maps stay on your device — [markdown-mindmap.com](https://markdown-mindmap.com).
© Alexander Gladski 2026
