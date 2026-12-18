# First sign-in setup

Apply `supabase/first-sign-in-setup.sql` in the Supabase SQL editor after the
Phase 8 ecosystem migration is installed. Apply it before deploying the
frontend. Do not rerun Phase 8's existing-profile membership backfill just
to enable this wizard.

The migration adds an onboarding flag for future profiles. It does not
update existing rows. After authentication, new profiles confirm their name,
choose a company they already belong to or create an empty company, and
review before saving. Guest sessions and existing profiles bypass the wizard.
Email confirmation and OAuth are still handled by Supabase Auth.

The authenticated setup function checks the caller's profile and membership,
saves the name and company in one transaction, and returns the same company
on an authorized retry. Creating a company uses Phase 8's creator-membership
trigger. This does not grant an application-wide role or implement invitations.

To exercise the frontend locally without production credentials, build a
separate preview with `VITE_SUPABASE_URL=https://setup-test.supabase.co` and
a nonempty dummy `VITE_SUPABASE_ANON_KEY`. Point `SETUP_TEST_URL` at the local
preview and run `node tests/first-sign-in.cjs`. Playwright intercepts
requests and supplies isolated fixtures for new, invited, existing and guest
sessions. Use staging to verify the migration and real OAuth callbacks before
production rollout.
