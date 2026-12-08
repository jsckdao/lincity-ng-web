add_library(xmlutil STATIC
  xmlutil.cpp
  xmlutil.hpp
)
target_link_libraries(xmlutil
  PUBLIC
  LibXml2::LibXml2
  PRIVATE
	fmt::fmt
)
target_include_directories(xmlutil INTERFACE ..)

# gettextutil only provides the _() / N_() / ngettext() helpers.  There is no
# gettext runtime in the web build, so the helpers are stubs that return the
# original strings (see gettextutil.hpp).  P4 replaces them with a runtime
# catalogue.
add_library(gettextutil INTERFACE gettextutil.hpp)
target_include_directories(gettextutil INTERFACE ..)

add_library(randutil STATIC randutil.cpp randutil.hpp)
target_include_directories(randutil INTERFACE ..)

# The asset layer: fetches the runtime resources (fonts, GUI XML, help
# documents, images) from the static web server while the game is running.
# See src/util/AssetManager.hpp for the details of the bridge.
add_library(assets STATIC
  AssetManager.cpp
  AssetManager.hpp
)
target_link_libraries(assets
  PUBLIC
  fmt::fmt
)
target_include_directories(assets INTERFACE ..)

add_library(ptrutil INTERFACE ptrutil.hpp)
target_include_directories(ptrutil INTERFACE ..)

# The list of the files in the user data directory (the configuration file
# and the savegames) is published to the browser, so that the savegames can
# be listed, exported and imported.  See src/util/UserData.hpp.
add_library(userdata STATIC
  UserData.cpp
  UserData.hpp
)
target_include_directories(userdata INTERFACE ..)

include_directories(.)
