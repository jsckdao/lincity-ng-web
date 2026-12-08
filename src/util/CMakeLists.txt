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

# gettextutil provides the _() / N_() / ngettext() helpers and the runtime
# message catalogue that backs them.  There is no gettext runtime in the web
# build: the catalogue is a JSON document that is fetched from the web server
# while the game is running (see src/util/gettextutil.cpp).
#
# The library must not depend on the asset layer: it only knows how to parse
# a catalogue that it is given.  main.cpp fetches the bytes and hands them
# over with i18n::loadCatalog().
add_library(gettextutil STATIC
  gettextutil.cpp
  gettextutil.hpp
  PluralExpression.hpp
)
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
