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

The signed app is for your own Macs. On another Mac, a downloaded copy also has to be
[notarized](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)
by Apple, or macOS will refuse to open it. The script does not do that yet.
