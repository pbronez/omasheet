cask "omasheet-app" do
  # version and sha256 are rewritten by scripts/cask-pin.
  version "0.0.0.0"
  sha256 "0000000000000000000000000000000000000000000000000000000000000000"

  url "https://github.com/pbronez/omasheet/releases/download/mac-#{version}/omasheet-macos-arm64.zip"
  name "Omasheet"
  desc "Plain-text spreadsheet with SI units, exact arithmetic and typed columns"
  homepage "https://github.com/pbronez/omasheet"

  depends_on arch: :arm64
  depends_on macos: :sequoia # the bundled Qt is Homebrew's, built for the Mac that made the release

  app "Omasheet.app"
  binary "#{appdir}/Omasheet.app/Contents/MacOS/omasheet"
end
