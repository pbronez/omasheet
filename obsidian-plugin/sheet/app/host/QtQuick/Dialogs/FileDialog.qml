import QtQml
import omasheet.host

// Qt's file dialog as the app uses it, asked in Obsidian: its folders are the vault's.
QtObject {
    enum FileMode { OpenFile, OpenFiles, SaveFile }

    property string title: ""
    property int fileMode: FileDialog.OpenFile
    property var nameFilters: []
    property string defaultSuffix: ""
    property url currentFolder
    property url selectedFile

    signal accepted()
    signal rejected()

    function open() {
        Vault.pick(this, fileMode === FileDialog.SaveFile, title, nameFilters.join("\n"), defaultSuffix, selectedFile);
    }
    // Called with the path picked, or nothing.
    function picked(path) {
        if (path.length === 0) {
            rejected();
        } else {
            selectedFile = "file://" + path.split("/").map(encodeURIComponent).join("/");
            accepted();
        }
    }
}
