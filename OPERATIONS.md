# Volunteer access and Operations Center

The development branch includes the GitHub Pages frontend, an independent Apps Script service under `apps-script/`, and isolated fixtures. The existing web pages and automated scripts remain the reference for production behavior. The new service uses the existing worksheets and submits to the existing Forms once explicitly configured.

## What is available

- The public signup calendar receives counts and generic reservations. Volunteer and kiosk sessions receive first names and last initials. Self-cancellation uses the existing contact confirmation, with verification performed in Apps Script. Coordinator cancellation uses a separate server-validated code.
- The check-in URL continues to work on personal devices, including links from GAH reminder emails. The two physical devices each have a one-time setup code. The browser stores a revocable session in its persistent profile. Tokens expire after two years. A coordinator session lasts 30 minutes.
- The Operations Center uses Google Identity Services and verifies Google's token, verified email and the current spreadsheet allowlist on each administrative request. Existing task readers expose scheduling, applications, directory, attendance, GAH, closures and opt-outs for review.
- Administrative edits cover volunteer phone and email, existing supervisor assignments and recurring group reservations, recurring bag packing and backup assignments, recurring GAH drivers, menus, announcements, food drives and the fundraising amount. Edits check for concurrent changes and formulas in the affected cells. The activity log records pending and completed changes, and undo verifies the current row before restoring values.
- The board and kiosk preview links exercise the actual display pages with isolated fixture data. Check-in previews never submit attendance. The `testdate` mode also uses samples and does not write attendance or populate the device attendance cache.

## Which live workflows still need integration

The pantry supplied the master script, closure mailer, and an older Apps Script calendar view privately. The source and recipient lists remain outside this public repository. The closure workflow uses the supplied mailer after applying the [closure integration instructions](apps-script/CLOSURE-INTEGRATION.md). Before enabling form writes, verify that the existing responses and installable triggers can be reached by Apps Script's form submissions from a staging deployment. Verify cancellations, confirmations, supervisor and GAH reminders, contact updates and manual attendance against staging Forms and Sheets. Public data access allowed several header checks, but the Volunteers tab did not return a usable header.

The remaining task interfaces depend on the existing automation or a confirmed data contract. Obtain the original Apps Script project files and installable trigger inventory for:

- The signup and cancellation update rules, group-reservation exceptions and notification behavior.
- Verify the Volunteers header in staging and test contact updates alongside the existing kiosk contact-update workflow.
- One-time bag packing substitutions, dated GAH drivers and helper edits, and how exceptions affect reminders.
- Hours corrections and reporting formulas, including the relationship between sign-in events and calculated Hours.
- Opt-out application and bulk recipient selection, preview, confirmation, and duplicate protection.
- Verification of the closure integration in a private staging copy and on a phone.

Before relying on access on either physical device, check the actual Windows launch configuration and iPad browser/profile. The kiosk screensaver setup is not implemented in `portal.html` in this checkout. The existing `attract.html` file was left in place, and the physical screensaver path and return-to-portal behavior need a device test.

## Stage the service and site

1. Use copies or sanitized test worksheets with the existing tab names and positions. For the full workflow, use the private staging copy of the bound script and follow the [closure integration instructions](apps-script/CLOSURE-INTEGRATION.md). For a standalone staging smoke test, add `Code.gs`, `Operations.gs`, `Closures.gs`, and `appsscript.json`, and add `function doPost(e) { return qfpOpsDoPost(e); }`. Closure email is available only in the integrated bound project. Keep the existing production projects and triggers in place.
2. In the staging master spreadsheet, create `Administrators` with row 1 exactly `Name`, `Google Email`, `Active`. Use a checkbox or `TRUE` in Active. Create `Operations Activity` with row 1 exactly `When`, `Administrator`, `Task`, `Operation`, `Row`, `Before`, `After`, `ID`. Keep these sheets under the pantry's existing data access controls. The activity log may contain earlier contact information.
3. Add the following under Apps Script **Project Settings → Script properties**.

   | Property | Staging value |
   | --- | --- |
   | `MASTER_ID`, `MENU_ID`, `ANNOUNCEMENTS_ID` | IDs of the three staging spreadsheets |
   | `VOLUNTEER_CODE`, `COORDINATOR_CODE` | Different new shared secrets. The coordinator secret should replace the previously published calendar code |
   | `BOARD_SETUP_CODE`, `KIOSK_SETUP_CODE` | Different random one-time setup secrets |
   | `DIRECTORY_KEY` | A long random secret for opaque self-cancellation directory IDs |
   | `GOOGLE_CLIENT_ID` | The staging OAuth web client ID |
   | `ENABLE_FORM_WRITES` | `false` until staging uses safe test Forms |
   | `SIGNUP_FORM_URL`, `CANCEL_FORM_URL`, `ATTENDANCE_FORM_URL` | Leave unset initially. For write tests, enter only dedicated staging Forms URLs ending in `/formResponse` |

4. In the pantry's Google Cloud OAuth configuration, create a **Web application** client and add the staging site's origin to **Authorized JavaScript origins**. Configure the consent audience as External. While the consent configuration is in testing, add both an account in the pantry's organization (if applicable) and an unrelated Google account as test users. Set the same public client ID in `qfp-config.js`. The service uses `openid email`; admin users do not need spreadsheet permissions.
5. In Apps Script, choose **Deploy → New deployment → Web app**, execute as the owner, and allow access to **Anyone**. Copy the deployed `/exec` URL to `qfp-config.js`. Use a separate staging host and browser profile for this site. Keep the staging pages and deployment separate from the production host and service.
6. Run `node --test tests/operations.test.cjs`. In the staging browser, check the network response as well as the display for the logged-out calendar. Test signup and cancellation against safe Forms only, including the form's existing entry mappings. Verify the browser can read the Apps Script response after Google redirects it, and verify the calendar, board and kiosk against the real staging data formats. Validate date rollover in Eastern time, the Saturday 2 a.m. menu change and announcement expiration. Verify both external Google login and in-session revocation by changing Active and making another request. Confirm menu and announcement edits appear in preview or staging display, and try undoing an edit after a later change to the same row.
7. If staging writes are needed, use cloned forms and update the entry IDs in the frontend and Apps Script if Google assigned new ones. Keep mail triggers disabled or point them at a test inbox. Enable `ENABLE_FORM_WRITES` in staging only, then test public signup, self-cancel, coordinator cancel, remote GAH sign-in/out and paired manual attendance. Disable the switch when testing is complete.

## Physical device setup

- On the Windows mini PC, open `board.html` in the same persistent Chrome profile used for the board's automatic launch. Enter the board setup code once. Close Chrome and reboot to verify the profile retains access. Incognito, ephemeral kiosk profiles, and browser policies that clear site data on exit will lose the token. Keep the existing Windows startup configuration and verify the launch path before changes.
- On the iPad, open `portal.html` in the same browser/profile used for normal kiosk operation. Enter the kiosk setup code once, open Sign In, and verify it opens directly. Reboot and verify both the sign-in flow and the existing screensaver. The kiosk setup code cannot authorize a smart board.
- To revoke a session at the device, use **Forget access on this device** from the portal or signup page where available. To revoke sessions at the service, remove the `session:` entries from Apps Script properties and issue fresh setup codes to affected devices. Restore a consumed setup code only by setting a new value in Script Properties. Use public-host-specific profiles for production enrollment.

## Production cutover and rollback

Only proceed after staging passes and the pantry approves. Record the current `main` commit and the existing Pages deployment. Save a copy of the active production Apps Script versions, project properties, triggers and Forms mappings. Set up a separate production deployment using the verified original spreadsheet IDs and production OAuth origin. Configure the production website with this deployment's public URL and client ID. Confirm form compatibility and connect verified automation before enabling production writes. Release the approved Pages change to `main` and enroll the two devices immediately. Validate without creating fictitious production records.

For immediate service containment, set `ENABLE_FORM_WRITES=false` and disable or roll back the production Apps Script deployment. To restore the previous site, revert the approved release on `main` and verify GitHub Pages publishes the revert. The old pages expose the original public roster and attendance interfaces, so use that rollback only with the pantry's explicit awareness of the privacy impact. Preserve real signup and attendance Form responses, inspect pending audit records and reconcile changes with the pantry before applying any spreadsheet restore.

## Remaining privacy limits

The pantry's spreadsheet sharing and existing Form URLs are unchanged. Some worksheets may be downloadable directly, outside the website. The workflow protects ordinary website visibility and does not make those source worksheets private. The shared volunteer code is intended for trusted volunteers. Authorized attendance clients need operational contact data for existing sign-in and contact-update workflows.

## Exercise the write workflows locally

Run `node --test tests/*.test.cjs` to exercise the actual Apps Script request dispatcher
against isolated worksheet data. The integration tests cover closure preview and confirmation,
calendar updates and removal, the test outbox, menu saves, stale edits, and activity undo.
Google identity, spreadsheets, and mail are replaced by local adapters. Test outbox entries are
captured in memory. This verifies application behavior before deployment to a private Google
staging project, where Google sign-in, Sheets behavior, and the legacy Gmail mailer still need a
test with staging accounts and data.
