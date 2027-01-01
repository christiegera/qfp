# Attendance surname validation — rollout checklist

## Findings

- `portal.html` links to `checkin.html`; `homeportal.html` links to `homecheckin.html`.
- The kiosk masks scheduled/current cards with `dispName` but posts the person's first and last fields separately to the attendance Google Form. Masking itself is not the source of abbreviated records.
- New volunteer and manual time methods previously checked only for nonempty names. Typed manual time entries also omitted email; scheduled records could carry old signup names and emails. GAH and role lookup could pick the first name/contact match.
- Home attendance uses `apps-script/Code.gs` in a separate web app, validates exact name and contact, and submits the matched person's data. Previously a one-letter surname in Signups could still pass.

## Rapid repeat taps

The kiosk blocks sign-out for the same volunteer for a full 60 seconds after sign-in, including confirmed attempts; it displays an already-signed-in message instead. From 60 seconds until ten minutes, the existing early sign-out confirmation remains. A duplicate In cannot post again while the person is signed in, including through the contact dialog. The five-second repeat-tap protection after a successful Out still allows an intentional return later the same day. Separate people are not locked out. This is a local kiosk safeguard, not cross-device server-side deduplication. Test repeat taps at 8, 9, 11 and 59 seconds and verify the form contains one In and no Out; at 60 seconds, check that the early sign-out confirmation appears. A genuine visit shorter than one minute needs a coordinator correction.

## Returning volunteers and multi-visit hours

Signed-out cards and the signed-out list now let a volunteer sign in again using the same name and contact details. Search also finds people who were signed out earlier even if their directory entry is not loaded yet. Each visit posts its own In and Out rows. The kiosk displays the latest visit, not the complete day's history.

**Live Hours tab finding:** Hours!A2 groups by name, email and date and reports min/max timestamps. Hours!G2 currently rounds the difference between those values up. This credits the gap between visits. The prior master report code sums Hours totals and counts unique dates. Do not enable same-day return on production before correcting the daily-hours calculation or verifying an equivalent fix.

The review branch includes a standalone helper, `master-sheet/AttendanceHours.gs`. Add it to the **master workbook Apps Script** (not the separate home app), then test on a copy of the workbook. On that copy replace only Hours!G2 with:

```gs
=QFP_VISIT_HOURS('Volunteer Shift Sign-in'!A2:H,A2:D)
```

The helper sums completed In/Out intervals for each exact name/email/date grouping, ignores repeated same-direction events without another matching event, ignores an unclosed visit, and preserves the existing rounding-up rule once per person/day. Manual time entries use their actual stated time. It does not reconcile historical aliases or conflicting emails, and ambiguous missing events must still be reviewed using the missing-sign-ins report. Hours!A:F continue to show the first and last observed timestamps (not uninterrupted working time); G becomes actual paired hours rounded up. Verify 9–10:30 and 12–2 yields 3.5 hours before rounding, 4 in Hours, not 5; check a single visit and an unmatched event too. Clean historical bad records separately. The helper is tested with synthetic inputs but not yet installed in the live sheet.

## Release

1. Review the branch and test against staging, using the staging setup in HOME-PORTAL.md. Test sign-in, sign-out, new volunteer, manual time backfill, scheduled abbreviated name, and two people sharing contact information. Verify the actual incoming form rows and downstream hours, not just the welcome screen.
2. Deploy the updated `apps-script/Code.gs` to the **separate home attendance web app** with the same existing properties and permissions (Deploy > Manage deployments > Edit > New version). Do not replace the large master workbook script with this file.
3. Deploy the updated site files. Refresh/reopen the kiosk to load the new JavaScript after deployment, preferably when nobody is clocked in.
4. Update the actual attendance Google Form (the one feeding Volunteer Shift Sign-in; last-name field `entry.998393206`). Open the **Last name** short-answer question, mark Required, select Response validation > Regular expression > Matches. Suggested pattern (test it in Forms before making it live):
   ```regex
   ^\s*\p{L}[\p{L}\p{M} .’'-]*\p{L}\p{M}*\s*$
   ```
   Custom error: **Please enter your full last name, not just your last initial.**
   Test W, W., blank (reject); Ng, O'Neil, García, Smith-Jones, de la Cruz (accept). If that Forms editor rejects Unicode properties, use the Length > Minimum character count > 2 rule only as a temporary fallback; it does not reject W. by itself. Do not enable a required rule until the updated kiosk and home app successfully submit complete names; the old kiosk uses no-cors and cannot confirm a server-side rejection.
5. Optionally put the same validation on the signup form's Last name question so future schedule entries cannot introduce initials. Keep attendance and signup Form settings separate.
6. In the **master workbook's existing** Apps Script (not tracked in this repository), the saved December 11 copy's `qfpAutoAddVolunteer_(e)` calls `qfpUpdateContactFromSignIn_(v)` on each incoming In before checking new volunteer status. For defense in depth, first confirm the current live code matches that copy, then add the following helper and guard. This is a post-submit guard: it prevents invalid rows from updating the contact directory but cannot prevent Google Forms from storing its original response. Do not delete attendance rows; review them with the coordinator so hours are not lost.

   Add a helper once:
   ```js
   function qfpAttendanceFullSurname_(value) {
     return /^\p{L}[\p{L}\p{M} .’'-]*\p{L}\p{M}*$/u.test(String(value || '').trim().normalize('NFC'));
   }
   ```
   Inside `qfpAutoAddVolunteer_(e)`, just after it reads `v` and before the attendance branch's contact update:
   ```js
   if (tab === 'Volunteer Shift Sign-in' && !qfpAttendanceFullSurname_(v[2])) {
     Logger.log('Incomplete attendance surname; review row ' + e.range.getRow());
     return;
   }
   ```
   The saved copy's `qfpAddToVolunteers_` also checks only `!first`; replace that line with `if (!first || !qfpAttendanceFullSurname_(last)) return 0;` to prevent backfill and signup paths from adding incomplete names. Check the application path first, since this guard applies to all new directory entries.
7. Run another newsletter preview after cleaning historical abbreviated and conflicting contact records separately. This code does not modify historical rows or the newsletter script.

## Limits

A complete surname is at least two letters, allowing internal spaces, accents, apostrophes, periods and hyphens. This intentionally excludes genuine one-letter surnames under the requested policy. Some legitimate surname formats outside that pattern need coordinator handling. Names that cannot be safely mapped from a short label are not guessed; search by full name or ask the coordinator. Home check-in still requires the name and contact on file; an outdated contact in a signup cannot authorize an existing master record. The kiosk still uses the existing direct Form POST and optimistic success message; it is not a confirmed server receipt. No live form, deployment, spreadsheet or historical data was changed by these code edits.
