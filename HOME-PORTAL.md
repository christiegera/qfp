# Home volunteer portal

The public Volunteer page links to `homeportal.html`. The home portal uses the same layout as the pantry portal, with its own check-in and signup pages. The home calendar requests counts by shift date, generic group reservation rules, and closure dates and labels. Home check-in looks up the entered name and email or phone on the server and returns a submission result. Cancellations use the link in the signup confirmation email.

The original `portal.html`, `checkin.html`, and `volunteer_signup.html` retain their current content. Anyone who can open those original URLs or the underlying shared spreadsheet can still follow their existing access paths. The home portal limits the data displayed on the public navigation path.

## Staging and release

1. Deploy the files in `apps-script/` in a separate Apps Script project. Execute as the owner and allow anonymous requests to the web app.
2. Configure `MASTER_ID` with the staging workbook ID. Give it the same Volunteers, Signups, Supervisors, and Closures tab layouts as the existing workbook.
3. Configure `ATTENDANCE_FORM_URL` and `SIGNUP_FORM_URL` with dedicated test Forms ending in `/formResponse`. Match each Form's entry identifiers to the configured fields. Set `ENABLE_FORM_WRITES` to `true` only when pointing to the intended Forms.
4. Set the deployment URL in `qfp-home-config.js` and serve the branch from a staging host. Run `node --test tests/home-portal.test.cjs` and exercise phone check-in, check-out, signup counts, and navigation back to the public portal. Verify the staging Forms and downstream handling before approving a live release.
