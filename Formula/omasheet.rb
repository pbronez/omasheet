class Omasheet < Formula
  desc "Plain-text spreadsheet with SI units, exact arithmetic and typed columns"
  homepage "https://github.com/pbronez/omasheet"
  # url, version and sha256 are rewritten by scripts/brew-pin.
  url "https://github.com/pbronez/omasheet/archive/6db212bfdbde9a7844b8190e9cd871243dc183a5.tar.gz"
  version "0.1.15.747"
  sha256 "dee443dc6d0dedf1a84a08f1670de9b6548613d3966bb01af20483ce979f2fd6"
  license "MIT"
  head "https://github.com/pbronez/omasheet.git", branch: "main"

  depends_on "rust" => :build
  depends_on :macos
  depends_on "qtbase"
  depends_on "qtdeclarative"
  depends_on "qtsvg"
  depends_on "qtwebview" # web links previewed beside the sheet

  deny_network_access!

  def fetch
    system "cargo", "fetch", *std_cargo_fetch_args
  end

  def install
    ENV["QMAKE"] = formula_opt_bin("qtbase")/"qmake"
    system "cargo", "install", *std_cargo_args(root: buildpath/"out", path: "omasheet-ui")

    # The bundle macos/build makes, less the copy of Qt: this one uses Homebrew's.
    cargo_version = File.read("Cargo.toml")[/^\[workspace\.package\]\nversion = "(.+)"/, 1]
    inreplace "macos/Info.plist", "@VERSION@", cargo_version

    iconset = buildpath/"omasheet.iconset"
    iconset.mkpath
    [16, 32, 128, 256, 512].each do |size|
      { "" => size, "@2x" => size * 2 }.each do |suffix, pixels|
        system "sips", "-z", pixels, pixels, "macos/icon.png",
               "--out", iconset/"icon_#{size}x#{size}#{suffix}.png"
      end
    end
    system "iconutil", "-c", "icns", iconset, "-o", "omasheet.icns"

    contents = prefix/"Omasheet.app/Contents"
    contents.install "macos/Info.plist"
    (contents/"MacOS").install "out/bin/omasheet"
    (contents/"Resources").install "omasheet.icns"
    system "codesign", "--force", "--sign", "-", prefix/"Omasheet.app"

    bin.write_exec_script contents/"MacOS/omasheet"
    pkgshare.install "examples"
    (pkgshare/"agent-skill").install "skill/omasheet"
  end

  def caveats
    <<~EOS
      To have Omasheet in Applications, link it once; upgrades keep the link:
        ln -sfn #{opt_prefix}/Omasheet.app /Applications/Omasheet.app
    EOS
  end

  test do
    assert_equal "1/2", shell_output("#{bin}/omasheet eval '1/3 + 1/6'").strip
    (testpath/"test.omx").write <<~OMX
      sheet Test

      | A | B |
      | - | - |
      | 2 | * |

      B := A * 3
    OMX
    assert_match "6", shell_output("#{bin}/omasheet print test.omx")
  end
end
