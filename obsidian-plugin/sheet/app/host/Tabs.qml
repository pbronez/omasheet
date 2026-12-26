import QtQuick
import io.omacom.omasheet
import omasheet.host

// In place of the app's App.qml: a window to each tab Obsidian opens, filling it.
QtObject {
    id: host

    property var open: ({})
    property Component fileType: Component { File {} }
    property QtObject cutHold: QtObject { property var grab: null; property var copy: null }

    property Component view: Main {
        id: window
        property string tabId
        minimumWidth: 0
        minimumHeight: 0
        flags: Qt.Window | Qt.FramelessWindowHint
        visibility: Window.FullScreen
        cutHold: host.cutHold
        onNewFile: Vault.newFile()
        onNewWindow: Vault.openFile(file.filePath)
        onOpenFile: function(url) { Vault.openFile(file.localPath(url)); }
        onDismissed: Vault.closeTab(tabId)

        // Obsidian saves as you go. What is still being typed is not in the file yet.
        property Timer saving: Timer {
            interval: 600
            onTriggered: if (window.file.modified && window.file.filePath.length > 0) window.file.save()
        }
        property Connections edits: Connections {
            target: window.file
            function onRevisionChanged() { if (window.file.modified) window.saving.restart(); }
        }
    }

    function openTab(id, path, screenName, dark) {
        var file = fileType.createObject(host);
        file.followTheme(dark);
        file.openPath(path);
        var screens = Qt.application.screens, on = screens[screens.length - 1];
        for (var i = 0; i < screens.length; i++)
            if (screens[i].name === screenName) on = screens[i];
        var window = view.createObject(host, { tabId: id, tab: 0, file: file, screen: on });
        open[id] = { file: file, window: window };
        window.requestActivate();
    }
    function closeTab(id) {
        var it = open[id];
        if (!it) return;
        delete open[id];
        if (it.file.modified && it.file.filePath.length > 0) it.file.save();
        // The window goes first: it reads the file until it is gone.
        it.window.visible = false;
        it.window.destroy();
        it.file.destroy(1000);
    }
    // Another program, or Obsidian's own sync, wrote the file.
    function changed(id) {
        var it = open[id];
        if (it && !it.file.modified) it.window.reloadFile();
    }
    // Makes an .omx file of a workbook or a table of data. Gives "+" and what
    // the import left behind, or "-" and why there is none.
    function importFile(path, target) {
        var file = fileType.createObject(host);
        var done = file.openPath(path) && file.saveUrl("file://" + target.split("/").map(encodeURIComponent).join("/"));
        var said = done ? "+" + file.notes : "-" + file.status;
        file.destroy();
        return said;
    }
    function activate(id) {
        if (open[id]) open[id].window.requestActivate();
    }
    function retheme(dark) {
        for (var id in open) open[id].file.followTheme(dark);
    }
    function status(id) {
        return open[id] ? open[id].file.status : "";
    }
}
