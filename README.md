# mayb3line.com — first version

This is a fresh static website. It does not replace anything until you publish it.

## Preview

Extract the ZIP and open `index.html`. The artwork, navigation and gallery work without a server. punkch4t needs its original database connection.

## Connect punkch4t

Copy the exact `vent-config.js` file from the existing maybelinesdiary repository into this folder, replacing the placeholder. Keep the existing Supabase project, public/publishable key and username login scheme. Do not create a new database or rerun the original setup SQL. Existing users may need to log in again on the new domain.

Once connected, test with two existing accounts to verify friend requests, messages, forum notifications, replies and profile activity. In-page alerts and number badges use the existing live subscription and polling. Optional system desktop notifications work while the website is open in a background tab with browser permission; notifications when the entire website/browser is closed would require a separate web-push backend.

## Add media

Place photos and MP4s inside `assets/media/` and list them in `media.js`. Examples are included there. The gallery automatically adds filters and a fullscreen-friendly viewer. Personal media is intentionally empty until you choose what goes in the new site.

## Edit social links and publish

The links in `index.html` use the previous site's artist accounts. Update them if your handles have changed. Upload the contents of this folder (not the outer folder) to a new GitHub Pages repository, keep the `assets` folder structure intact, and configure the new custom domain using your domain provider's DNS settings. Do not delete your existing repository until the new website and punkch4t have been tested.
