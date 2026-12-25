cask "omasheet-app" do
  # version, sha256 and the macOS it needs are rewritten by scripts/cask-pin.
  version "0.1.15.779"
  sha256 "76eb7ea68844a8c39c02325b8b25e81dfbae713c6a71e921537ceb5eb9b4508a"

  url "https://github.com/pbronez/omasheet/releases/download/mac-#{version}/omasheet-macos-arm64.zip"
  name "Omasheet"
  desc "Plain-text spreadsheet with SI units, exact arithmetic and typed columns"
  homepage "https://github.com/pbronez/omasheet"

  depends_on arch: :arm64
  depends_on macos: :sonoma

  app "Omasheet.app"
  binary "#{appdir}/Omasheet.app/Contents/MacOS/omasheet"
end
