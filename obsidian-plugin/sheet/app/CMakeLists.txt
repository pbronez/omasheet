# Links the Rust library, Qt and main.cpp into omasheet.js and omasheet.wasm.
cmake_minimum_required(VERSION 3.24)
project(omasheet LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_AUTOMOC ON)
find_package(Qt6 REQUIRED COMPONENTS Core Gui Network Qml Quick QuickControls2 QuickLayouts Svg)

qt_add_executable(omasheet main.cpp)
qt_add_resources(omasheet host PREFIX "/host" BASE host FILES
  host/Tabs.qml host/QtQuick/Dialogs/qmldir host/QtQuick/Dialogs/FileDialog.qml)
target_link_libraries(omasheet PRIVATE ${RUST_LIB}
  Qt6::Core Qt6::Gui Qt6::Network Qt6::Qml Qt6::Quick Qt6::QuickControls2 Qt6::Svg)

# The QML modules the app imports, but for Qt's own dialogs: host/ has others in
# their place, which are not found if Qt's are linked in. The app's QML is out
# of this folder so that it is not looked through as it is.
file(READ ../qml/Main.qml main)
string(REPLACE "import QtQuick.Dialogs" "// " main "${main}")
file(WRITE ${CMAKE_BINARY_DIR}/imports/Main.qml "${main}")
set_property(TARGET omasheet APPEND PROPERTY QT_QML_IMPORT_SCANNER_EXTRA_ROOT_PATHS ${CMAKE_BINARY_DIR}/imports)
qt_import_qml_plugins(omasheet)

target_link_options(omasheet PRIVATE
  -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB -sINITIAL_MEMORY=64MB -sSTACK_SIZE=5MB
  -sFORCE_FILESYSTEM=1
  -sENVIRONMENT=web)
set_target_properties(omasheet PROPERTIES QT_WASM_EXTRA_EXPORTED_METHODS "ENV")
