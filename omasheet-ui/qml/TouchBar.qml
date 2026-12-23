// Prototype: today's Qt app on iPad and iPhone (issue 33). Not for merging.
//
// What the menu bar and the shortcut keys do on a desktop, as buttons a finger
// can hit; and, while a formula is typed, the characters the on-screen
// keyboard hides behind two switches.
import QtQuick
import QtQuick.Layouts

Rectangle {
    id: bar
    required property var win
    required property var file
    required property var grid
    readonly property bool typing: win.editor !== null
    color: win.panelColor
    implicitHeight: 48

    component TouchButton: Rectangle {
        id: button
        property string label: ""
        property bool on: false
        signal tapped()
        implicitWidth: Math.max(44, text.implicitWidth + 16)
        implicitHeight: 44
        radius: 8
        opacity: enabled ? 1 : 0.35
        color: tapper.pressed || on ? Qt.rgba(bar.win.accentColor.r, bar.win.accentColor.g, bar.win.accentColor.b, 0.22) : "transparent"
        Accessible.role: Accessible.Button
        Accessible.name: label
        Accessible.onPressAction: tapped()
        Text {
            id: text
            anchors.centerIn: parent
            text: button.label
            color: bar.win.textColor
            font.pixelSize: 17
        }
        TapHandler { id: tapper; onTapped: button.tapped() }
    }

    RowLayout {
        visible: !bar.typing
        anchors.fill: parent
        anchors.leftMargin: 6
        anchors.rightMargin: 6
        spacing: 0
        TouchButton { label: "Open"; onTapped: bar.win.guard("open") }
        Text {
            Layout.fillWidth: true
            text: (bar.file.modified ? "* " : "") + bar.file.fileName
            color: bar.win.textColor
            font.pixelSize: 15
            font.bold: true
            elide: Text.ElideMiddle
            horizontalAlignment: Text.AlignHCenter
        }
        TouchButton { label: "\u21B6"; Accessible.name: "Undo"; enabled: bar.file.canUndo; onTapped: bar.file.undo() }
        TouchButton { label: "\u21B7"; Accessible.name: "Redo"; enabled: bar.file.canRedo; onTapped: bar.file.redo() }
        TouchButton { label: "Plot"; on: bar.win.showPlot; onTapped: bar.win.showPlot = !bar.win.showPlot }
        TouchButton { label: "Save"; enabled: bar.file.modified; onTapped: bar.win.save() }
    }

    RowLayout {
        visible: bar.typing
        anchors.fill: parent
        anchors.leftMargin: 6
        anchors.rightMargin: 6
        spacing: 0
        TouchButton {
            label: "Cancel"
            onTapped: {
                // As Escape does, in the cell and in the box at the top.
                bar.win.barEdit = null;
                if (bar.win.editing) {
                    bar.win.editor.done = true;
                    bar.win.stopEditing();
                } else {
                    bar.grid.forceActiveFocus();
                }
            }
        }
        Flickable {
            Layout.fillWidth: true
            Layout.fillHeight: true
            contentWidth: keys.implicitWidth
            clip: true
            Row {
                id: keys
                height: parent.height
                Repeater {
                    model: ["=", "+", "-", "*", "/", "(", ")", "[", "]", ";", ":", ".", ",", "'"]
                    TouchButton {
                        required property string modelData
                        label: modelData
                        onTapped: {
                            var e = bar.win.editor;
                            if (e.selectionStart !== e.selectionEnd)
                                e.remove(e.selectionStart, e.selectionEnd);
                            e.insert(e.cursorPosition, modelData);
                        }
                    }
                }
            }
        }
        TouchButton {
            label: "Done"
            onTapped: {
                if (bar.win.editing)
                    bar.win.commitEditing();
                else
                    bar.grid.forceActiveFocus(); // the box writes as it loses the keyboard
            }
        }
    }

    Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: bar.win.lineColor }
}
