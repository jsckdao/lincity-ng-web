
include_directories(.)
include_directories(${CMAKE_CURRENT_BINARY_DIR})

# The libxml++ (glibmm) compatibility layer.  It provides <libxml++/...>
# headers implemented on top of plain libxml2, so that the ~60 source files
# that include them keep working unchanged.
include_directories(${CMAKE_CURRENT_SOURCE_DIR}/compat)

configure_file(config.h.in config.h)

add_subdirectory(gui)
add_subdirectory(lincity)
add_subdirectory(lincity-ng)
add_subdirectory(util)
