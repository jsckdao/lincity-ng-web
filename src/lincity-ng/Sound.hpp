/* ---------------------------------------------------------------------- *
 * src/lincity-ng/Sound.hpp
 * This file is part of Lincity-NG.
 *
 * Copyright (C) 2005      Wolfgang Becker <uafr@gmx.de>
 * Copyright (C) 2025      David Bears <dbear4q@gmail.com>
 * Copyright (C) 2026 Marc Young <myoung008@gmail.com>
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License along
 * with this program; if not, write to the Free Software Foundation, Inc.,
 * 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301 USA.
** ---------------------------------------------------------------------- */

#ifndef __SOUND_HPP__
#define __SOUND_HPP__

#include <SDL3_mixer/SDL_mixer.h>   // for MIX_Audio
#include <cstddef>
#include <filesystem>
#include <map>           // for multimap
#include <memory>        // for shared_ptr
#include <string>        // for basic_string, string, operator<
#include <vector>        // for vector

class MapTile;
class ResourceGroup;

//TODO make use for these:
enum MusicState {
    PLAY, PAUSE, STOP
};

//Used for changing tracks.
enum MusicTransport {
    NEXT_TRACK, PREV_TRACK, NEXT_OR_FIRST_TRACK
};

struct song {
    std::string title;
    std::filesystem::path filename;
    int trackNumber;
    float lowestTechLevel;
    float highestTechLevel;
};

/**
 * The sound effects of the game.
 *
 * The web build fetches the sound effects from the web server while the
 * game is running:
 *
 *   1. loadAssets() fetches the small manifest "sounds/sounds.xml" and
 *      parses it.  The manifest says which file belongs to which sound
 *      (the global scope) and which files belong to which resource group
 *      (the scope of a construction).  No audio file is loaded yet.
 *   2. The sounds of the global scope are fetched right away: they are
 *      needed for the click sound of the menu.
 *   3. The sounds of a resource group are fetched the first time the group
 *      is used (see requestGroupSounds()).  They are decoded as soon as
 *      they arrive and are then ready for the next playback.
 *
 * The constructor of the object must not touch any resource: it runs
 * before the asset layer exists (see main.cpp), so loadAssets() has to be
 * called separately.
 */
class Sound
{
public:
    Sound();
    ~Sound();

    /**
     * Fetch the sound manifest and the sound effects it lists.
     *
     * Has to be called after assets::init().  It is idempotent.
     */
    void loadAssets();

    void playSound(const std::string& name);
    void playSound(const MapTile& tile);
    void playASound(MIX_Audio *chunk);
    /**
     * Request the sounds of a resource group.
     *
     * The sounds of a group are fetched the first time the group is used.
     * The method is idempotent: the files of a group are only fetched once.
     */
    void requestGroupSounds(ResourceGroup* group);
    void playMusic();
    static void musicHalted(void *userdate, MIX_Track *track);
    void changeTrack(MusicTransport command);
    void enableMusic(bool enabled);
    /** set Music volume 0..100, 0=silent */
    void setMusicVolume(int vol);
    /** set Sound effect volume (0..100) */
    void setSoundVolume(int vol);
    /** Load song data from theme directory */
    void loadMusicTheme();
    /** information about currently playing track. Title, filename, track number, and tech levels allowed to play it. */
    song currentTrack;

    void setTechLevel(int tech) { tech_level = tech; }


private:
    /** One sound effect of the manifest. */
    struct SoundSlot {
        /** the asset key of the file, e.g. "sounds/Click.wav" */
        std::string key;
        /** the decoded sound; null as long as it has not arrived */
        MIX_Audio* audio = nullptr;
        /** the file has been requested */
        bool requested = false;
    };

    /** A sound slot and the place it belongs to. */
    struct SlotRef {
        /** the slot itself */
        SoundSlot* slot = nullptr;
        /** the resource group of the slot; null for the global sounds */
        ResourceGroup* group = nullptr;
        /** the index of the slot in the chunk list of the group */
        std::size_t index = 0;
    };

    /** Parse "sounds/sounds.xml" and build the tables of the sounds. */
    void parseManifest();
    /** Add a file of the global scope to the table of the global sounds. */
    void addGlobalSound(const std::string& file);
    /**
     * Finish the current <group> of the manifest.
     *
     * A group with a resourceID belongs to the scope of that resource
     * group, a group without one belongs to the global scope.
     */
    void finishGroup(const std::vector<ResourceGroup*>& resources,
        const std::vector<std::string>& files);
    /** Build the index of the slots that use a certain file. */
    void buildSlotIndex();
    /** Fetch the files of the slots that have not been requested yet. */
    void requestSlots(std::vector<SoundSlot>& slots);
    /** Decode a file that has arrived and hand it to its slots. */
    void decodeSound(const std::string& key);
    /** Hand a decoded sound to all the slots that use the file. */
    void assignSound(const std::string& key, MIX_Audio* audio);
    std::string getIdName(const std::string& filename);

    /** The global sounds: the name of the sound -> the files it can be. */
    std::map<std::string, std::vector<SoundSlot> > waves;
    /** The sounds of the resource groups. */
    std::map<ResourceGroup*, std::vector<SoundSlot> > groupSounds;
    /** All the slots that use a certain file. */
    std::map<std::string, std::vector<SlotRef> > slotsByKey;
    /** The decoded files (a file is only decoded once). */
    std::map<std::string, MIX_Audio*> decoded;
    /** The manifest has been parsed. */
    bool manifestParsed = false;
    /** The asset layer has been asked for the sounds. */
    bool assetsRequested = false;
    /** The callbacks of the asset layer may still use this object. */
    std::shared_ptr<bool> alive;

    bool audioOpen;
    MIX_Audio* currentMusic;
    int totalTracks;
    std::vector<song> playlist;

    int tech_level = 0;

    MIX_Track *musicTrack;
    MIX_Track *soundTrack;
    MIX_Mixer *mixer;
};

//TODO: singleton
Sound* getSound();

#endif

/** @file lincity-ng/Sound.hpp */
