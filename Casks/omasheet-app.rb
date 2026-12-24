cask "omasheet-app" do
  # version, sha256 and the macOS it needs are rewritten by scripts/cask-pin.
  version "0.0.0.0"
  sha256 "0000000000000000000000000000000000000000000000000000000000000000"

  url "https://github.com/pbronez/omasheet/releases/download/mac-#{version}/omasheet-macos-arm64.zip"
  name "Omasheet"
  desc "Plain-text spreadsheet with SI units, exact arithmetic and typed columns"
  homepage "https://github.com/pbronez/omasheet"

  depends_on arch: :arm64
  depends_on macos: :sequoia

  app "Omasheet.app"
  binary "#{appdir}/Omasheet.app/Contents/MacOS/omasheet"
end
