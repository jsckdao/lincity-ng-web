/*
Copyright (C) 2005 Matthias Braun <matze@braunis.de>

This program is free software; you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation; either version 2 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program; if not, write to the Free Software Foundation,
Inc., 51 Franklin Street, Fifth Floor, Boston, MA 02111-1301  USA
*/

/**
 * @author Matthias Braun
 * @file TextureManager.cpp
 */

#include "TextureManager.hpp"

#include <SDL3/SDL.h>             // for SDL_GetError, SDL_Surface
#include <SDL3_image/SDL_image.h> // for IMG_Load, IMG_Load_IO
#include <cassert>                // for assert
#include <filesystem>             // for path, operator/
#include <iostream>               // for char_traits, basic_ostream, operator<<
#include <sstream>                // for basic_stringstream
#include <stdexcept>              // for runtime_error
#include <string>                 // for basic_string
#include <utility>                // for pair, make_pair
#include <vector>                 // for vector

#include "Filter.hpp"             // for color2Grey
#include "lincity-ng/Config.hpp"  // for getConfig, Config
#include "util/AssetManager.hpp"  // for assets::get, assets::request, ...

TextureManager* texture_manager = 0;

TextureManager::~TextureManager()
{
    for(Textures::iterator i = textures.begin(); i != textures.end(); ++i)
        delete i->second;
}

bool
TextureManager::replaceTextureContent(Texture*, SDL_Surface*)
{
    // The renderer specific subclasses (TextureManagerSDL) override this.
    return false;
}

int
TextureManager::addContentListener(ContentListener listener)
{
    int id = nextListenerId++;
    contentListeners[id] = std::move(listener);
    return id;
}

void
TextureManager::removeContentListener(int id)
{
    contentListeners.erase(id);
}

namespace {

/** Decode an image from the bytes that were fetched from the web server. */
SDL_Surface*
decodeImage(const std::vector<uint8_t>& bytes, TextureManager::Filter filter)
{
    if(bytes.empty())
        return nullptr;
    SDL_IOStream* io = SDL_IOFromConstMem(bytes.data(), bytes.size());
    if(!io)
        return nullptr;
    // IMG_Load_IO with closeio = true closes the stream for us.
    SDL_Surface* image = IMG_Load_IO(io, true);
    if(!image)
        return nullptr;

    switch(filter) {
        case TextureManager::FILTER_GREY:
            color2Grey(image);
            break;
        case TextureManager::NO_FILTER:
            break;
        default:
            std::cerr << "Unknown filter specified for image.\n";
            assert(false);
            break;
    }
    return image;
}

} // namespace

Texture*
TextureManager::createPlaceholder()
{
    // A 1x1 fully transparent image.  The callers of load() dereference the
    // texture without a null check, so a placeholder is a lot safer than a
    // null pointer.
    SDL_Surface* surface = SDL_CreateSurface(1, 1, SDL_PIXELFORMAT_RGBA32);
    if(!surface)
        return nullptr;
    // A null rectangle fills the whole surface with transparent black.
    SDL_FillSurfaceRect(surface, nullptr, 0);
    Texture* texture = create(surface);
    SDL_DestroySurface(surface);
    return texture;
}

Texture*
TextureManager::load(const std::filesystem::path& filename, Filter filter)
{
    // The key is the path relative to the assets root (e.g.
    // "images/gui/pbar_bg.png").
    const std::string key = assets::toKey(filename);

    TextureInfo info;
    info.filename = key;
    info.filter = filter;

    Textures::iterator i = textures.find(info);
    if(i != textures.end()) {
        return i->second;
    }

    SDL_Surface* image = nullptr;

    const std::vector<uint8_t>* bytes = assets::get(key);
    if(bytes) {
        image = decodeImage(*bytes, filter);
        if(!image)
            std::cerr << "warning: could not decode the image " << key << ": "
                      << SDL_GetError() << "\n";
    }
    else {
        // TEMPORARY (P2-a): the tile images, the sounds, the music and the
        // scenarios are still preloaded into the wasm file system.  P2-b
        // moves them to the fetch path as well and this fallback goes away.
        std::filesystem::path fsPath = getConfig()->appDataDir.get() / key;
        if(std::filesystem::exists(fsPath)) {
            image = IMG_Load(fsPath.string().c_str());
            if(image) {
                switch(filter) {
                    case FILTER_GREY:
                        color2Grey(image);
                        break;
                    case NO_FILTER:
                        break;
                    default:
                        std::cerr << "Unknown filter specified for image.\n";
                        assert(false);
                        break;
                }
            }
        }
    }

    if(!image) {
        // The image is not available yet.  Return a 1x1 transparent
        // placeholder (the callers dereference the texture without a null
        // check) and request the asset.  The texture is replaced in place
        // as soon as the image arrives.
        std::cerr << "warning: the image " << key << " is not available yet\n";
        assets::request(key);

        Texture* placeholder = createPlaceholder();
        textures.insert(std::make_pair(info, placeholder));

        // Replace the placeholder when the asset arrives.
        assets::whenSettled(key, [this, info]() { replaceTexture(info); });
        return placeholder;
    }

    Texture* result = create(image);
    SDL_DestroySurface(image);
    textures.insert(std::make_pair(info, result));

    return result;
}

void
TextureManager::replaceTexture(const TextureInfo& info)
{
    Textures::iterator i = textures.find(info);
    if(i == textures.end())
        return;

    const std::vector<uint8_t>* bytes = assets::get(info.filename);
    if(!bytes)
        return;   // the asset could not be fetched; keep the placeholder

    SDL_Surface* image = decodeImage(*bytes, info.filter);
    if(!image) {
        std::cerr << "warning: could not decode the image " << info.filename
                  << ": " << SDL_GetError() << "\n";
        return;
    }

    Texture* texture = i->second;
    if(!replaceTextureContent(texture, image)) {
        // The renderer does not support replacing the content: create a new
        // texture and use it from now on.  (The components that hold the old
        // texture keep the placeholder, but this never happens with the SDL
        // renderer.)
        Texture* fresh = create(image);
        i->second = fresh;
        delete texture;
        texture = fresh;
    }
    SDL_DestroySurface(image);

    // Tell the components that the texture changed, so that they can
    // recalculate their size and mark themselves dirty.
    for(std::map<int, ContentListener>::iterator l = contentListeners.begin();
        l != contentListeners.end(); ++l)
    {
        l->second(texture);
    }
}


/** @file gui/TextureManager.cpp */
