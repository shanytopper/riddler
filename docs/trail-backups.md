# Back up and move trails

Sign in to the operator console and open **Tracks → Backups & import**. Choose **Download all trails** and keep the JSON file somewhere private outside the browser. Use **Export** beside one trail to move just that trail. If someone else has been editing on another device, choose **Refresh** first.

Each trail file contains the saved draft and the current published version when available. This includes GPS pins, station order, private authoring notes in the draft, riddles, answers, hints, translations, rules and map settings. Files are readable text. Keep them out of public repositories and player downloads. They exclude player records, scores, older publications, map tiles and image bytes. Save any open editor changes first.

## Restore a trail without changing the original

1. Choose **Choose file**, or select **Review** beside a dated browser copy.
2. Check the trail names and station counts. Uncheck any trails you want to skip. For a trail with both versions, the draft is selected by default. Select the published version to recover what players saw.
3. Confirm **Import**. Each selection becomes a new private draft in the configured venue. Use the links in the confirmation to open the copies. You can edit the names before publishing.

Review happens locally. Only the selected versions go to the server when you confirm. The server validates the selection and saves it in a single transaction. A failed validation leaves the database unchanged. If you lose the connection after confirming, check Tracks for the imported copies before trying again. Repeating a successful import creates another copy.

The picker accepts files up to 64 MiB. Import up to 500 trails and 10 MiB per selection. For a larger collection, select smaller groups or export individual trails.

## Automatic copies

Opening the signed-in console, creating a trail, finishing a walk as a draft, saving, importing, publishing or choosing **Refresh** requests the latest saved trail data. This browser keeps the last seven distinct snapshots of the collection. An unchanged snapshot refreshes the time without using another slot. Empty and failed responses leave older copies in place.

Copies stay on this device in this browser profile after sign-out. **Pause and clear copies** removes these copies and turns off automatic saving here. Download important files before doing that. Clearing site data, losing the device or changing the site address can make the copies inaccessible. Keep downloaded files separately so you can recover if the service disappears. Automatic copies only run while the console is open.

## Carry an unfinished walk to another phone

An unfinished walk stays in the browser used to record it. Under **Unfinished walk**, choose **Download walk**. On the other phone, sign in and use **Choose file → Import walk**. Open the walk and continue recording. This preserves the pin positions, their recorded accuracy, the route choice and notes. It never replaces an existing walk. Only saving the walk as a draft sends it to the server.

## Restore the entire service

Use the [encrypted database recovery procedure](database-recovery.md) for original IDs, live versions, stored bundles and player data. This requires a separate backup job and an empty destination database. For a trail-only recovery, set up a venue and use the console to import the JSON file, review the drafts and publish when ready.
