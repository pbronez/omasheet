# Signing the Mac app yourself

You don't need an Apple developer account to build or use Omasheet: `macos/build`
makes an app that runs on your Mac without one. With a paid account you can sign that
app as your own, outside the App Store. Then:

- macOS knows each new version as the same app, so permissions you gave it should last.
- The app is allowed a folder of its own in iCloud Drive. Omasheet does not save
  there by default yet.

Your copy has its own bundle ID, so macOS treats it as a different app from anyone
else's. `.omx` files are the same in all of them. The name on your account can be
read from any copy you sign.

## Set up, once

In these, use a name you control in place of `com.example`. Choose it with care, as
an iCloud container may not be renamed or removed later.

1. **Make a certificate request.** In Keychain Access, choose Certificate Assistant >
   Request a Certificate from a Certificate Authority, and save it to disk.
2. **Create the certificate.** In
   [Certificates](https://developer.apple.com/account/resources/certificates/list), add a
   **Developer ID Application** certificate from that request. Only the Account Holder
   can. Download it and double-click it. The private key stays in your keychain.
3. **Create the iCloud container.** In
   [Identifiers](https://developer.apple.com/account/resources/identifiers/list), add an
   iCloud container, such as `iCloud.com.example.omasheet`.
4. **Create the App ID.** Add an App ID there too, with an explicit bundle ID such as
   `com.example.omasheet`. Turn on iCloud, and assign the container to it.
5. **Create the profile.** In
   [Profiles](https://developer.apple.com/account/resources/profiles/list), add a
   **Developer ID** profile for that App ID and certificate. Download it to
   `~/.config/omasheet/signing.provisionprofile`.

If you change the App ID later, make the profile again.

## Build and sign

```sh
macos/build
macos/sign
```

The signed app is `macos/dist/signed/Omasheet.app`. Copy it to Applications:

```sh
ditto macos/dist/signed/Omasheet.app /Applications/Omasheet.app
```

If `/Applications/Omasheet.app` is a link or another copy, remove that first.

The profile is the only setting: the script reads the bundle ID, team, container and
certificate from it. To keep it elsewhere, give its path as `macos/sign PROFILE` or in
`OMASHEET_PROFILE`. Never commit it, or the certificate.

The first time, macOS asks to let `codesign` use your key. **Always Allow** saves
answering for each of over a hundred files. To undo it, open the key in Keychain
Access and remove `codesign` under Access Control.

## Giving it to other people

On another Mac, a downloaded copy also has to be
[notarized](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)
by Apple, or macOS will refuse to open it. Apple checks it for malicious software,
usually within minutes.

Apple needs to know who is asking. In App Store Connect, under
[Users and Access > Integrations](https://appstoreconnect.apple.com/access/integrations/api),
make a **team key** with the Developer role. The Account Holder may have to request
access there first. Download the key, a `.p8` file, which Apple offers only once, and
note its key ID and the issuer ID above the list. Then save them in your keychain under a
name, here `omasheet`:

```sh
xcrun notarytool store-credentials omasheet --key AuthKey_KEYID.p8 --key-id KEYID --issuer ISSUER
```

From then on, after `macos/sign`:

```sh
macos/notarize --keychain-profile omasheet
```

That leaves `macos/dist/signed/omasheet-macos-arm64.zip` (or `x86_64`), ready to share.

## Releasing from your Mac

GitHub is often short of Macs, and a release there can wait for hours. With the
certificate, profile and Apple key set up as above, and [`gh`](https://cli.github.com)
signed in, this makes the same release on your own Mac:

```sh
macos/release
```

It needs Homebrew's Qt (`brew install qt`), which `brew uninstall omasheet` removes if nothing
else uses it.

It releases the tip of `main` on GitHub, whatever is in your checkout, and builds in
`~/Library/Caches/omasheet-release`, which you can delete at any time. It stops GitHub's
own try at that version, uploads the app as a draft, and has the "Mac publish" workflow
publish it once the tests have passed. `macos/release --no-publish` only makes the app.

The app then needs a macOS about as new as yours, because Homebrew's Qt is built for the
macOS it is installed on. GitHub builds on macOS 15, so its releases run on older Macs than
one made on macOS 27. The app and the Homebrew cask both say which macOS they need.

If your Apple key is not called `omasheet` in the keychain, give its name in
`OMASHEET_NOTARY_PROFILE`.

## Signed releases from GitHub

The "Mac release" workflow does all of this on each push to `main`: it builds the app
for Apple silicon, signs and notarizes it, waits for the tests, and publishes the zip as a
prerelease such as `mac-0.1.15.731`. If any step fails, nothing is published. GitHub is
often short of Macs and gives up on a job that waits too long for one, so "Mac release
retry" starts it again until it gets through. Both are off until you turn them on:

1. **Export the certificate.** In Keychain Access, under My Certificates, export your
   Developer ID Application certificate as a `.p12` file, with a strong password.
2. **Make the environment.** In the repository's Settings > Environments, add
   `mac-signing`. Under Deployment branches and tags, choose Selected branches and tags and
   add `main`, so that no other branch can reach the secrets.
3. **Add the secrets** to that environment, from a clone of the repository. The commands
   without a file ask for the value:

   ```sh
   base64 -i certificate.p12 | gh secret set MACOS_CERTIFICATE --env mac-signing
   gh secret set MACOS_CERTIFICATE_PASSWORD --env mac-signing
   base64 -i ~/.config/omasheet/signing.provisionprofile | gh secret set MACOS_PROFILE --env mac-signing
   gh secret set NOTARY_KEY --env mac-signing < AuthKey_KEYID.p8
   gh secret set NOTARY_KEY_ID --env mac-signing
   gh secret set NOTARY_ISSUER_ID --env mac-signing
   ```

   In a fork, `gh` may pick the original repository, so add `--repo OWNER/omasheet`.
4. **Delete** the `.p12` file. Keep the `.p8` somewhere safe or delete it too: you can
   always make another.
5. **Turn it on:** `gh variable set MAC_RELEASES --body true`. The next push to `main` is
   released, or run the workflow by hand from the Actions tab.

Anyone with the certificate can sign software as you, and whatever reaches `main` is
signed, so take care over who can push there. If the certificate leaks,
[ask Apple to revoke it](https://developer.apple.com/support/certificates/).
