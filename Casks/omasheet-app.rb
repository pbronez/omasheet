cask "omasheet-app" do
  # version, sha256 and the macOS it needs are rewritten by scripts/cask-pin.
  version "0.1.15.764"
  sha256 "c91451b097212cbac8de6ad3d66a118e6b078e2b368380dfc10a7bed0be488fb"

  url "https://github.com/pbronez/omasheet/releases/download/mac-#{version}/omasheet-macos-arm64.zip"
  name "Omasheet"
  desc "Plain-text spreadsheet with SI units, exact arithmetic and typed columns"
  homepage "https://github.com/pbronez/omasheet"

  depends_on arch: :arm64
  depends_on macos: :golden_gate

  app "Omasheet.app"
  binary "#{appdir}/Omasheet.app/Contents/MacOS/omasheet"
end
