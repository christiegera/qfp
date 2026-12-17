# Volunteer privacy release

This branch can ship independently from the Operations Center. It keeps the public portal, signup, application, handbook, orientation and emergency URLs. Public calendar responses contain counts and generic group reservations. Volunteer access unlocks initials on the calendar and restricted handbook sections. Personal check-in opens without a volunteer code. On a phone or home browser, volunteers enter their name and the email or full phone number already on file. The shared attendance screen and attendance feed require enrollment as a pantry kiosk. The smart board has its own device token. Coordinator cancellation requires a separate code.

## Prepare a private staging deployment

1. Use a standalone Apps Script project with the files under `apps-script/`, including the manifest. Set up staging copies or sanitized fixtures of the master workbook with the existing tab names and a separate set of test Forms. Ensure `Closures` contains all intended dates before cutover.
2. Generate the restricted handbook content with `python scripts/export-handbook-private.py 5b492c65695174e83b10b2ca9b9dbe31f603dfd7`. Paste the resulting function into a **private** Apps Script file. Review the content for outdated contacts or document links before publishing. The output includes private contact data and belongs outside Git.
3. Set these Script Properties in the staging project.

   | Property | Value |
   | --- | --- |
   | `MASTER_ID` | Staging master workbook ID |
   | `VOLUNTEER_CODE` | New shared volunteer code |
   | `COORDINATOR_CODE` | Separate new coordinator code |
   | `BOARD_SETUP_CODE`, `KIOSK_SETUP_CODE` | Two different random one-time device codes |
   | `DIRECTORY_KEY` | Long random value used to protect the existing self-cancellation lookup |
   | `ENABLE_FORM_WRITES` | `false` until the test Forms are ready |
   | `SIGNUP_FORM_URL`, `CANCEL_FORM_URL`, `ATTENDANCE_FORM_URL` | Dedicated staging Form URLs ending in `/formResponse` |

4. Deploy the web app to execute as the owner and allow the public calendar to reach it. Set its deployment URL in the staging site's `qfp-config.js`. Keep code values, spreadsheet contents and private handbook output out of the shared repository.
5. Run `node --test tests/privacy.test.cjs`. In staging check the anonymous calendar response, both handbook URLs, public application, volunteer access persistence and forget flow, the iPad, Windows board, remote check-in using both contact methods, and coordinator cancellation. Verify a remote session cannot read attendance or submit through the kiosk endpoint. Test Form writes and downstream automation only with test Forms and test recipients. Enroll the iPad under Staff kiosk setup on the Volunteer Portal, and the smart board from its setup screen. Use the persistent browser profile on each device.

## Check the older Apps Script calendar

The original Apps Script project has its own public `doGet` and a callable `getShiftData` function. The inspected implementation returns volunteer initials, supervisor contact details and group information. The production URL is also used by Job Interest submissions, so keep that `doPost` handler and its URL.

In a private staging copy of that original project, replace `doGet` with an informational page containing a link to the current signup calendar, and remove the unused legacy `getShiftData` function. Verify that Job Interest form submission still works in staging. On approved cutover, update the deployed version and verify every still-active legacy deployment. Older deployments can keep serving their earlier source until they are updated or archived.

## Cutover and rollback

Coordinate the final web deployment and the legacy Apps Script change. Verify the new web service using its deployment URL before approving GitHub Pages release. Update the live site's configuration and enroll the devices after approval. If the release is rolled back to the former pages, the previous public visibility will return.

This release controls what the website sends visitors. Direct spreadsheet access follows Google's existing sharing settings. Previously published HTML can also persist in public Git history or cached copies. Rotate the old handbook and coordinator codes at cutover.
