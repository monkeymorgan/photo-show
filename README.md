# Photo Show

A full-screen slideshow of your own photo folders, with keys to tag, rotate and delete the photo on screen.
It runs on this Mac only and uploads nothing.

## Start

```bash
~/code-me/photo-show/start
```

It opens in its own Chrome window, or your default browser if Chrome isn't installed. Press Ctrl+C in Terminal to stop it.
It needs [uv](https://docs.astral.sh/uv/). `PHOTO_ROOT` changes the photo folder (normally `~/Pictures/2020s`), and `PORT` the port (8790).

## Keys

| Key | Does | Key | Does |
|---|---|---|---|
| Space | Play or pause | `/` | Filters |
| ← → | Back, next | S | Shuffle again |
| D or Delete | Move to the Bin | L | Play a Live Photo |
| Z | Undo delete, as many times as you like | M | Sound on videos |
| T | Tag | I | Hide the caption |
| 1 to 9 | Tag with one key | F | Full screen |
| R, Shift+R | Rotate right, left | O | Show in Finder |
| C | Copy these to a new folder | ? | All keys |

`1` is Favourite. Each new tag takes the next free number; the order is in `data/tag-keys.json`.

## Filters

- **Time:** the last 7 or 30 days, 3 or 12 months, or any number of days, weeks, months or years. Also "on this day", "this week in past years", years, months, and from/to dates. Relative times count back from today.
- **Source, tags, type** (photos, videos or both) and **order**. The number beside each choice is how many it would show.

## Copy to a new folder

Press `C`, or use the button at the bottom of the filters, to copy everything the current filters show, not only what the slideshow has reached. You choose the name and place; without a choice it goes in `~/Pictures/Photo Show Copies` (`PHOTO_COPIES` changes that).

- The originals are only read. The folder is always a new one: if the name is taken, it becomes "Name 2".
- Dates and Finder tags are copied too, and a Live Photo's video comes along. All copies are in one folder; if two sources share a file name, the second gets "(2)".
- On the same APFS disk the copies take almost no extra space, because macOS shares the data until one of them changes.
- A photo you rotated here is copied unrotated for other apps, because the picture itself is never rewritten.

## Folders

`YEAR/YEAR Source/optional month/2026-04-04_11-11-59….jpg`. The source is the folder under the year, without the year in front, so a new source or year appears after a reload. The date comes from the file name, or from the file's own time if the name has none.

## What happens to your photos

- **Delete** moves the file to the macOS Bin, never further. A Live Photo's picture and video go together. A file that changed since it was listed is left alone.
- **Tags** are normal Finder tags, stored on the file, so Finder and Spotlight can find them too. They can be lost if you email or upload a photo, or copy it to a non-Mac drive.
- **Rotate** is remembered on the file for this app only. The picture is not rewritten, so other apps show it as before.
- Just after the show moves on by itself, D, T, R and the number keys pause instead of acting, so a late press can't hit the wrong photo.
- Chrome can't show HEIC, so JPEG copies are made in `data/cache` (up to 2 GB; the oldest go first when it starts).

## Parts

`library.py` reads the folders · `mac.py` Bin and Finder tags · `app.py` local server · `static/filter.js` filters · `static/app.js` the page.
Run `./check` for the tests. They use generated pictures and a pretend Bin.
