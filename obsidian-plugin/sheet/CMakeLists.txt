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
qt_import_qml_plugins(omasheet PATH_TO_SCAN ${CMAKE_CURRENT_SOURCE_DIR}/qml)
target_link_options(omasheet PRIVATE
  -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB -sINITIAL_MEMORY=64MB -sSTACK_SIZE=5MB
  -sFORCE_FILESYSTEM=1 -sEXPORTED_RUNTIME_METHODS=FS,ENV,callMain,specialHTMLTargets,UTF16ToString,stringToUTF16,JSEvents,HEAPU8
  -sENVIRONMENT=web)
