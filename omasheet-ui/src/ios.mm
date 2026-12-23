// Prototype: today's Qt app on iPad and iPhone (issue 33). Not for merging.
#include "ios.h"

#include <QByteArray>
#include <QFile>
#include <QFileInfo>
#include <QString>
#include <functional>
#include <stdexcept>

#import <Foundation/Foundation.h>

namespace {
QString to_qt(rust::Str s) { return QString::fromUtf8(s.data(), qsizetype(s.size())); }

[[noreturn]] void fail(const QString &why) { throw std::runtime_error(why.toStdString()); }

QByteArray read_all(QFile &file) {
  if (!file.open(QIODevice::ReadOnly)) fail(file.errorString());
  QByteArray bytes = file.readAll();
  if (file.error() != QFileDevice::NoError) fail(file.errorString());
  file.close();
  return bytes;
}

void write_all(QFile &file, rust::Str text) {
  if (!file.open(QIODevice::WriteOnly | QIODevice::Truncate)) fail(file.errorString());
  if (file.write(text.data(), qint64(text.size())) != qint64(text.size()) || !file.flush())
    fail(file.errorString());
  file.close();
}

// Run `act` while no other program that coordinates (iCloud Drive, Files)
// reads or writes the file. The read also has iCloud Drive bring the file down.
void coordinated(const QString &path, bool writing, const std::function<void(const QString &)> &act) {
  @autoreleasepool {
    NSURL *url = [NSURL fileURLWithPath:path.toNSString()];
    NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
    NSError *error = nil;
    __block std::exception_ptr thrown;
    __block bool ran = false;
    const std::function<void(const QString &)> *work = &act;
    void (^body)(NSURL *) = ^(NSURL *at) {
      ran = true;
      try { (*work)(QString::fromNSString(at.path)); } catch (...) { thrown = std::current_exception(); }
    };
    if (writing)
      [coordinator coordinateWritingItemAtURL:url options:0 error:&error byAccessor:body];
    else
      [coordinator coordinateReadingItemAtURL:url options:0 error:&error byAccessor:body];
    if (thrown) std::rethrow_exception(thrown);
    if (!ran) fail(error ? QString::fromNSString(error.localizedDescription) : QStringLiteral("no access"));
  }
}
} // namespace

rust::String ios_read(rust::Str path) {
  QFile scope(to_qt(path)); // holds the access open for the coordinator too
  scope.exists();
  QByteArray bytes;
  coordinated(to_qt(path), false, [&](const QString &at) { QFile file(at); bytes = read_all(file); });
  return rust::String(bytes.constData(), size_t(bytes.size())); // throws if not UTF-8
}

void ios_write(rust::Str path, rust::Str text) {
  QFile scope(to_qt(path));
  scope.exists();
  coordinated(to_qt(path), true, [&](const QString &at) { QFile file(at); write_all(file, text); });
}

int32_t ios_save_over(rust::Str path, rust::Str saved, rust::Str text) {
  QFile scope(to_qt(path));
  scope.exists();
  int32_t result = 0;
  coordinated(to_qt(path), true, [&](const QString &at) {
    QFile file(at);
    if (!file.exists()) { result = 2; return; }
    QByteArray now = read_all(file);
    QByteArrayView held(now);
    if (held != QByteArrayView(saved.data(), qsizetype(saved.size()))
        && held != QByteArrayView(text.data(), qsizetype(text.size()))) { result = 1; return; }
    write_all(file, text);
  });
  return result;
}

rust::String ios_resource(rust::Str name) {
  @autoreleasepool {
    NSString *path = [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:to_qt(name).toNSString()];
    return rust::String(path.UTF8String);
  }
}
