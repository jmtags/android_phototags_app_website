# Business photo gallery

The business portal has Overview and Photo gallery tabs. The gallery shows finished
JPEG/PNG/WebP layouts grouped by device and upload date in Asia/Manila, with newest
or oldest first, 24 files per page with small lazy-loaded thumbnails, and a separate file preview. Individual camera
captures and animated GIFs are not listed.

## Setup

1. Apply `supabase/migrations/202611300001_business_photo_gallery.sql` to the
   website database through the normal migration process. The same SQL is included
   in `supabase/one_time_supabase_setup.sql` for fresh installations. This adds two
   nullable ownership columns, an index, and a service-role-only reporting function.
   It does not update or delete existing records.
2. Deploy the website. `/api/business/gallery` uses the existing business router;
   no additional Vercel function or environment variable is required. Existing
   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` configuration is used server-side.
3. Install the gallery-enabled Android app. Pair the device securely with the
   business portal. Older pairings without a stored device payment token need a
   fresh pairing code; enabling PayMongo or taking a payment is not required.
4. Confirm the existing hourly `cleanup-photo-downloads` job is configured and
   running. It already uses each row's `cleanup_after` deadline, so its code does
   not need to change. Expired gallery files are hidden immediately; physical
   removal occurs on the next successful cleanup run.

Do not change the main website's Vercel Root Directory or the separate Light
service. This feature uses Android business ownership and the existing private
`photobooth-downloads` bucket; it does not use Light records.

## Upload and access behavior

`POST /api/upload` still accepts anonymous QR uploads. Supplying a `deviceId`
requires the existing paired-device Bearer token. The server validates the token
and active business, derives the business ID from the device record, and snapshots
both IDs on the upload row. A client-supplied business ID is ignored.

Authenticated layouts have a seven-day retention deadline from upload. Anonymous
QR uploads keep their existing 24-hour retention. QR codes still expire after
30 minutes in both cases. Existing uploads are not backfilled: they have no
trusted device association.

The Android finished-layout export uploads to the gallery even when download QR
is disabled. Work remains on the existing background executor, independent of
printing and local saving. When business association fails, QR-enabled sessions
fall back to the existing anonymous QR flow. Gallery-only upload failures are
logged without interrupting the session. Internet is required; failed uploads are
not queued for later retry or backfill. Local copies remain the recovery source.

Business sessions are required to list files or request a preview. The SQL
function scopes all results to the authenticated business's snapshot ID and
excludes missing Storage objects, unfinished uploads and expired records.
Re-pairing a device does not transfer previous business photos. Historical device
tabs remain visible to the business that owned those photos until they expire.
Preview URLs expire within five minutes, capped by the file's retention deadline;
the UI provides Reload preview when a link expires. No bucket is made public.

The preview includes Print and Download buttons. Each action refreshes business
authorization and fetches the full original image before opening an image-only
browser print view or saving the file with its displayed filename. Print uses
the browser's printer dialog; it does not send a new print job to the Android
booth. Pop-ups must be allowed for the print view. Download uses a local Blob URL
so cross-origin Storage URLs save the image instead of opening another tab.
Thumbnail URLs are signed in one batch for only the current page, with a second
business ownership filter and the same retention cap. Thumbnail display contains
the whole layout without cropping; it uses the existing original image and does
not require Supabase image transformation or another database migration.

## Auto print new arrivals

Apply `supabase/migrations/202612010001_business_gallery_watch.sql` after the base
gallery migration. It adds a read-only, service-role-only function; it does not
change existing photos, licensing, payments, devices, or Light records. The same
SQL is appended to the fresh-install setup script. No Android update is needed
beyond the existing gallery-enabled app.

In Photo gallery, select a device and turn **Auto print new layouts** on. Allow
the print pop-up and keep it open. Auto print starts off each time the gallery
opens and is enabled only for that browser/gallery session and device. It keeps
working while a date folder or image preview is open. Refreshing/reloading does
not silently re-arm it. Switching devices, leaving the gallery, closing the print
window, or turning the switch off stops the session and discards pending jobs.
An already open print dialog must be completed or canceled in that dialog.

The first watch request records the server time and skips existing images.
Subsequent checks run about every ten seconds while idle (background tabs can be
throttled by the browser). Arrival time is the private Storage object's creation
time, so a layout whose upload finishes later is detected even if its metadata
row was created earlier. All date folders for the selected device are watched,
including across midnight. Cursor timestamp precision and ID tie-breaking allow
24-file batches to be drained without skipping equal timestamps. Only completed,
unexpired files owned by the current business are returned.

Jobs are sent to one reusable print window sequentially. The next job waits for
the prior `afterprint` event. An in-session seen-ID set prevents duplicate updates,
and a browser Web Lock prevents two tabs from automatically printing for the same
business/device at once. Browsers without Web Locks offer manual printing only.
The directory refreshes automatically every ten seconds, even when Auto print is
off, and refreshes immediately when the print watcher reports arrivals. Background
updates preserve the current preview and page. On returning to the browser tab,
the directory refreshes again. A View latest layouts button opens the newest date
folder when arrivals belong to another day. Existing thumbnail URLs are reused
until near expiry to avoid downloading all original images every ten seconds.

The default **Latest images** view resolves the newest available date on the
server on every refresh, always using newest-first/page one. It follows new
uploads and date changes without pinning the live list to a previously opened
folder. **Date folders**, older pages and custom sorting remain explicit browsing
choices; click Latest images to return to the live list. The existing preview
stays open while the live list updates. The gallery displays its last successful
update time. Every list refresh bypasses browser caches and uses a unique query
value. If another refresh is requested while a fetch is in flight, one follow-up
fetch is queued so an arrival does not get lost behind an older response. This
uses the existing gallery RPC and requires no additional database migration.

Normal browser print dialogs still apply. The website cannot enable silent
printing; unattended output requires an externally configured kiosk/browser
printing setup. The `afterprint` event does not confirm paper output or distinguish
Print from Cancel. Canceled/failed/ambiguous jobs are never retried automatically;
use the manual Print button for missed layouts. Network/authentication/setup
failures stop and turn off Auto print rather than issuing uncertain duplicate
jobs. A new session skips all files that already exist when it starts.

Tests exercise the SQL cursor and ownership boundaries, queue ordering,
deduplication, stopping, and ambiguous failure behavior. Browser checks mock
uploads and print dialogs; they do not verify a physical printer or live merchant
session. References: [browser print behavior](https://developer.mozilla.org/en-US/docs/Web/API/Window/print),
[afterprint](https://developer.mozilla.org/en-US/docs/Web/API/Window/afterprint_event).

### Windows Chrome without the Print confirmation

Download `/downloads/PhotoTags-Silent-Print.cmd` from the Auto print settings and
run it on the PC connected to the printer. It uses the installed Google Chrome
and a dedicated `%LOCALAPPDATA%\PhotoTags\PrintBrowser` profile, so ordinary Chrome
windows do not absorb the launch flags or share this profile's printing settings.
It does not edit the registry, install software, store credentials in the script,
or change the Windows default printer.

1. Choose **1 — one-time printer setup**. Log in to the business portal in the
   new browser, open an image, and Print once with the normal dialog. Choose the
   physical printer, correct paper/orientation and copies. Do not select Save as
   PDF. This step saves the destination and settings in this dedicated profile.
2. Close **all** PhotoTags Print Browser windows. Normal Chrome windows can remain
   open. Run the launcher again and choose **2 — start silent printing**.
3. Select the gallery device, turn Auto print on, allow its pop-up, and keep the
   print window open. Chrome is launched with `--kiosk-printing`, which submits
   print preview automatically using the saved printer/settings. Use this launcher
   every time; opening the website in regular Chrome still requires confirmation.

Close all dedicated windows before changing modes: Chrome can otherwise reuse an
existing process and ignore new startup flags. The website cannot detect or
enable this browser flag itself. A brief preview may appear during submission.
Verify paper output on the actual printing PC. Automated browser checks simulate
print dialogs; they do not establish driver/printer compatibility or physical
output. The flag's behavior is documented in the
[Chromium source](https://github.com/chromium/chromium/blob/main/chrome/common/chrome_switches.h).

### Mac Chrome without the Print confirmation

Download `/downloads/PhotoTags-Silent-Print.command` in the Auto print settings.
Open Terminal and run:

```sh
bash "$HOME/Downloads/PhotoTags-Silent-Print.command"
```

If the browser saved it outside Downloads, use the actual downloaded path. The
launcher finds Chrome in `/Applications` or the user's `~/Applications` folder.
It uses macOS `open -n -a ... --args` to launch a separate browser instance with
the dedicated `~/Library/Application Support/PhotoTags/PrintBrowser` profile.
The setup and silent modes share this profile and saved printer settings.

Choose **1** to select and test the physical printer once. Close all PhotoTags
Print Browser windows, rerun the launcher, and choose **2** for silent printing.
Then turn Auto print on in the gallery and keep the print window open. The same
Chrome `--kiosk-printing` flag is used on Windows and Mac. Normal Chrome browsing
remains separate. The script does not use sudo, edit system printer settings,
disable macOS security, or embed login credentials.

The `.command` file must retain LF line endings (specified in `.gitattributes`).
Running it through Terminal does not require a downloaded executable bit. macOS
launching and physical printer output require verification on the actual Mac;
Windows-hosted browser tests do not establish Mac hardware compatibility.

## Validation

`npm test` covers ownership, re-pairing isolation, retention, incomplete uploads,
sorting/pagination, filter validation, endpoint authentication and unchanged QR
expiry/anonymous upload behavior using local PGlite and mocked Storage signing.
`npm run build` checks the frontend. Android JVM tests and Kotlin compilation
check the app change. Browser checks use mocked business API responses and do not
establish that a live business login or real device upload has succeeded.

After setup, verify on a securely paired device with QR enabled and disabled:
finish a layout, confirm local saving/printing, open its device/date folder in
the business portal, and view it while signed in. Also confirm a second business
cannot retrieve its file ID. Never use live payments for this check.
