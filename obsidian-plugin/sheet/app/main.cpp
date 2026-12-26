// Starts the app's window in a page. The page is given `Module.omasheet`, whose
// functions Tabs.qml calls through `Vault`, and calls the functions bound below.
#include <QScreen>
#include <QGuiApplication>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickStyle>
#include <QPointer>
#include <QMap>
#include <QUrl>
#include <emscripten/bind.h>
#include <emscripten/val.h>
#include <memory>

extern "C" void omasheet_register();

using emscripten::val;

static val page() { return val::module_property("omasheet"); }
static val js(const QString &s) { return val::u16string(reinterpret_cast<const char16_t *>(s.utf16())); }
static QString qt(const val &v) { return QString::fromStdString(v.as<std::string>()); }

class Vault : public QObject {
    Q_OBJECT
public:
    Q_INVOKABLE void openFile(const QString &path) { page().call<void>("openFile", js(path)); }
    Q_INVOKABLE void newFile() { page().call<void>("newFile"); }
    Q_INVOKABLE void closeTab(const QString &id) { page().call<void>("closeTab", js(id)); }
    Q_INVOKABLE void pick(QObject *dialog, bool save, const QString &title, const QString &filters,
                          const QString &suffix, const QUrl &suggested) {
        const int n = ++asked_;
        dialogs_.insert(n, dialog);
        page().call<void>("pick", n, save, js(title), js(filters), js(suffix), js(suggested.toLocalFile()));
    }
    void picked(int n, const QString &path) {
        if (QPointer<QObject> dialog = dialogs_.take(n))
            QMetaObject::invokeMethod(dialog, "picked", Q_ARG(QVariant, path));
    }

private:
    int asked_ = 0;
    QMap<int, QPointer<QObject>> dialogs_;
};

static Vault *vault;
static QObject *tabs;

static QVariant call(const char *method, QVariantList a = {}) {
    QVariant out;
    a.resize(4);
    const auto m = [&](auto... args) { QMetaObject::invokeMethod(tabs, method, Q_RETURN_ARG(QVariant, out), args...); };
    if (qstrcmp(method, "importFile") == 0)
        m(Q_ARG(QVariant, a[0]), Q_ARG(QVariant, a[1]));
    else if (qstrcmp(method, "openTab") == 0)
        m(Q_ARG(QVariant, a[0]), Q_ARG(QVariant, a[1]), Q_ARG(QVariant, a[2]), Q_ARG(QVariant, a[3]));
    else
        m(Q_ARG(QVariant, a[0]));
    return out;
}

EMSCRIPTEN_BINDINGS(omasheet) {
    emscripten::function("sheetOpen", +[](val id, val path, bool dark) {
        call("openTab", {qt(id), qt(path), QGuiApplication::screens().last()->name(), dark});
    });
    emscripten::function("sheetClose", +[](val id) { call("closeTab", {qt(id)}); });
    emscripten::function("sheetChanged", +[](val id) { call("changed", {qt(id)}); });
    emscripten::function("sheetActivate", +[](val id) { call("activate", {qt(id)}); });
    emscripten::function("sheetTheme", +[](bool dark) { call("retheme", {dark}); });
    emscripten::function("sheetStatus", +[](val id) { return call("status", {qt(id)}).toString().toStdString(); });
    emscripten::function("sheetImport", +[](val path, val target) {
        return call("importFile", {qt(path), qt(target)}).toString().toStdString();
    });
    emscripten::function("sheetPicked", +[](int n, val path) { vault->picked(n, qt(path)); });
}

int main(int argc, char **argv) {
    static int count = argc;
    QQuickStyle::setStyle("Material");
    // Neither goes out of scope: the page goes on calling them once main is done.
    new QGuiApplication(count, argv);
    QGuiApplication::setQuitOnLastWindowClosed(false);
    QGuiApplication::setApplicationName("omasheet");
    omasheet_register();
    vault = new Vault;
    qmlRegisterSingletonInstance("omasheet.host", 1, 0, "Vault", vault);
    auto *engine = new QQmlApplicationEngine;
    engine->addImportPath("qrc:/host");
    engine->load(QUrl("qrc:/host/Tabs.qml"));
    if (engine->rootObjects().isEmpty())
        qFatal("the window did not load");
    tabs = engine->rootObjects().constFirst();
    return 0;
}

#include "main.moc"
