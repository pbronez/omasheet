// Prototype: today's Qt app on iPad and iPhone (issue 33). Not for merging.
//
// Laid over the rows on a touch screen, where it takes every touch: the cells'
// own mouse areas select on a drag, and the rows have no scroll of their own
// for a finger. A drag scrolls, a tap selects or picks, a tap on the selected
// cell edits it, a long press opens the menu, and a pinch zooms.
import QtQuick

Flickable {
    id: pad
    required property var win
    // The rows, whose scroll is a number, and the view that scrolls across.
    required property var rows
    required property var across
    required property var grid

    contentWidth: across.contentWidth
    contentHeight: rows.contentHeight
    boundsBehavior: Flickable.StopAtBounds
    flickableDirection: Flickable.AutoFlickDirection
    interactive: !pinch.active
    clip: true

    readonly property bool busy: moving || pinch.active
    onBusyChanged: win.touchMoving = busy
    onMovementEnded: win.snapX()
    onContentXChanged: if (moving) across.contentX = contentX
    onContentYChanged: if (moving) rows.contentY = contentY

    // Where the app scrolls by itself, the pad goes with it.
    Binding { target: pad; property: "contentX"; value: pad.across.contentX; when: !pad.moving; restoreMode: Binding.RestoreNone }
    Binding { target: pad; property: "contentY"; value: pad.rows.contentY; when: !pad.moving; restoreMode: Binding.RestoreNone }

    // The row and column under a point of the content; -1 for the row
    // numbers, and null past the last column.
    function hit(x, y) {
        var vy = y - contentY, vx = x - contentX;
        // The frozen rows and columns stay where they are.
        var row = win.frozenRows > 0 && vy < win.topOf(win.frozenRows) ? win.rowAt(win.placeAtY(vy)) : win.rowAtY(y);
        var at = win.frozenCols > 0 && vx < win.frozenEdge ? vx : x;
        if (at < win.gutterWidth)
            return { row: row, col: -1 };
        at -= win.gutterWidth;
        for (var c = 0; c < win.colWidths.length; c++) {
            if (at < win.colWidths[c])
                return { row: row, col: c };
            at -= win.colWidths[c];
        }
        return null;
    }

    function tap(x, y) {
        var to = hit(x, y);
        if (to === null) {
            win.commitEditing();
            return;
        }
        // While a formula is typed, a tap puts in the cell's reference.
        if (win.canPick() && to.col >= 0) {
            if (to.row !== win.curRow || to.col !== win.curCol) {
                win.pickPress(to.row, to.col, false, false);
                win.stopPicking();
            }
            return;
        }
        var again = !win.editing && to.row === win.curRow && to.col === win.curCol && win.hasCursor;
        if (win.editing)
            win.commitEditing();
        win.closeMeta();
        grid.forceActiveFocus();
        if (to.col < 0)
            win.selectLine(true, to.row, false);
        else if (again)
            win.startEditing(null);
        else
            win.selectCell(to.row, to.col, false);
    }

    TapHandler {
        gesturePolicy: TapHandler.DragThreshold
        onTapped: function(point) { pad.tap(point.position.x, point.position.y); }
        onLongPressed: {
            var to = pad.hit(point.position.x, point.position.y);
            if (to !== null && !pad.win.canPick())
                pad.win.openMenu(to.row, to.col);
        }
    }

    PinchHandler {
        id: pinch
        target: null
        property int from: 0
        onActiveChanged: {
            if (active)
                from = pad.win.fontSize;
            else
                pad.win.file.saveFontSize(pad.win.fontSize);
        }
        onActiveScaleChanged: {
            if (!active)
                return;
            var size = Math.max(8, Math.min(40, Math.round(from * activeScale)));
            if (size === pad.win.fontSize)
                return;
            // The row at the top stays at the top.
            var top = pad.rows.contentY / pad.win.rowHeight;
            pad.win.fontSize = size;
            pad.rows.contentY = pad.rows.clamp(top * pad.win.rowHeight);
        }
    }
}
