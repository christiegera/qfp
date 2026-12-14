# Connect the existing closure mailer in staging

The Operations Center calls the pantry's existing recipient selection, inbox grouping, message templates, and Gmail sender. Keep the original source and recipient lists in the private Apps Script project. The files shared for this work contained one apparent syntax error in the closure recipient list, a missing comma between two entries. Check the live editor before applying that correction to a staging copy.

## Prepare the staging project

1. Copy the spreadsheet and its bound Apps Script project into a private staging copy. Keep production deployments and triggers in place. Verify the staging project uses America/New_York. Disable any installed staging trigger that can send real mail, and use sanitized data.
2. Add the repository's `Code.gs` under a new filename such as `OperationsApi.gs`, plus `Operations.gs` and `Closures.gs`. Preserve the bound project's existing manifest, Gmail advanced service, and OAuth scopes. Add any needed scopes listed in this repository's manifest to the staging manifest without replacing its existing configuration.
3. Add this dispatch at the top of the **existing** `doPost(e)`, before the Job Interest code. This keeps the existing form-encoded route available.

   ```js
   const opsBody = e && e.postData && e.postData.contents;
   if (opsBody && opsBody.trim().startsWith('{')) {
     try {
       if (JSON.parse(opsBody).service === 'qfp-operations') return qfpOpsDoPost(e);
     } catch (_) {
       // Leave other requests to the existing handler.
     }
   }
   ```

4. In the existing `getSupervisor` and `qfpSheet_` functions, replace `SpreadsheetApp.getActiveSpreadsheet()` with `qfpClosureSpreadsheet_()`. Add this function to the existing project. Apps Script web requests need the explicit spreadsheet ID.

   ```js
   function qfpClosureSpreadsheet_() {
     const id = PropertiesService.getScriptProperties().getProperty('MASTER_ID');
     return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
   }
   ```

## Adapt the existing sender

Make these targeted changes to the original Closure Emails file in staging.

- Change the signature to `function closureProcessRow_(sh, r, approvedRecipients)`.
- Use `var lock = approvedRecipients ? null : LockService.getScriptLock();`. Change the existing wait and release calls to `if (lock) lock.waitLock(30000);` and `if (lock) lock.releaseLock();`. The Operations Center holds that same lock and passes the approved list. The existing spreadsheet trigger still acquires the lock itself.
- Inside the `try` block, immediately after the existing column C check, recheck that the latest date and reason still match the values read before acquiring the lock. Then record the in-progress status so an interrupted send leaves visible status.

   ```js
   var latest = sh.getRange(r, 1, 1, 2).getValues()[0];
   var latestDate = closureToDate_(latest[0]);
   if (!latestDate || Utilities.formatDate(latestDate, tz, 'yyyy-MM-dd') !== key ||
       String(latest[1] || '').trim() !== reason) return;
   sh.getRange(r, 3).setValue('Sending — verify delivery before any retry');
   SpreadsheetApp.flush();
   ```

- Replace `var who = closureGroup_(closureRecipients_(date));` with `var who = approvedRecipients || closureGroup_(closureRecipients_(date));`.
- Change the error text in column C to `'Error — delivery may be partial. Check sent mail before retrying.'`. The Operations Center blocks another send for that date once delivery has been attempted. Review Gmail Sent and contact any missed recipients individually if an attempt was interrupted.

Set `CLOSURE_INTEGRATION=ready` in staging after these changes, and keep `ENABLE_CLOSURE_EMAILS=false`. Follow the main guide for the staging web app and OAuth setup. Check that the existing Job Interest route still works on the staging deployment. Test closure previews with synthetic names, emails and schedules. To exercise sending, first replace all staging FYI addresses with test inboxes and verify the staging sender configuration routes *all* mail only to test inboxes, including the summary. Then briefly set `ENABLE_CLOSURE_EMAILS=true` in staging. Check shared inbox deduplication, missing-email call lists, schedule changes between preview and send, and a second click or retry. Restore the flag to false afterward.

Saving without emailing updates the Closures tab immediately and does not invoke the sender. Removing a closure clears its date and reason and preserves the audit history. It does not send a reopening notice. The signup calendar reads closures from the same tab. Before cutover, make sure that the intended holiday closures are present in the tab.
