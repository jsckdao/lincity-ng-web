/* ---------------------------------------------------------------------- *
 * src/lincity-ng/Sound.cpp
 * This file is part of Lincity-NG.
 *
 * Copyright (C) 2005      Wolfgang Becker <uafr@gmx.de>
 * Copyright (C) 2025      David Bears <dbear4q@gmail.com>
 * Copyright (C) 2026      Marc Young <myoung008@gmail.com>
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

#include "Sound.hpp"

#include <SDL3/SDL.h>                     // for SDL_GetError
#include <SDL3_mixer/SDL_mixer.h>         // for Mix_Volume, Mix_FreeMusic
#include <fmt/base.h>                     // for println
#include <fmt/format.h>                   // for format
#include <libxml++/parsers/textreader.h>  // for TextReader
#include <libxml++/ustring.h>             // for ustring
#include <stdio.h>                        // for stderr, size_t, fprintf, NULL
#include <stdlib.h>                       // for rand
#include <cassert>                        // for assert
#include <cmath>                          // for round
#include <iostream>                       // for basic_ostream, operator<<
#include <optional>                       // for optional
#include <stdexcept>                      // for runtime_error
#include <utility>                        // for pair
#include <vector>                         // for vector
#include <fmt/std.h> // IWYU pragma: keep

#include "Config.hpp"                     // for getConfig, Config
#include "lincity/lin-city.hpp"           // for MAX_TECH_LEVEL
#include "lincity/lintypes.hpp"           // for Construction
#include "lincity/resources.hpp"          // for ResourceGroup
#include "lincity/world.hpp"              // for MapTile
#include "util/AssetManager.hpp"          // for assets::get, assets::request
#include "util/xmlutil.hpp"               // for xmlParse, unexpectedXmlAttr...

Sound* soundPtr = 0;

Sound *getSound()
{
  return soundPtr;
}

/*
 * The manifest of the sound effects.
 *
 * The web build does not read the sound files from the file system: they
 * are fetched from the web server while the game is running.  The manifest
 * ("sounds/sounds.xml", 4 kB) is fetched first; it lists the files of the
 * global scope and the files of every resource group.  No audio file is
 * loaded here -- the files are fetched when they are needed.
 *
 * The structure of the manifest is:
 *
 *   <resources>
 *     <sound file="Click.wav" />              <- global scope
 *     <group>                                  <- global scope (no resourceID)
 *       <sound file="Build1.wav" />
 *     </group>
 *     <group>
 *       <resourceID name="Road" />             <- the scope of the group
 *       <sound file="TraficHigh1.wav" />
 *     </group>
 *   </resources>
 *
 * A group with a resourceID belongs to that resource group, a group without
 * one belongs to the global scope.  All the files of a resource group are
 * listed in the same order as in the manifest, because the order matters:
 * the first half of the sounds of a road are the sounds of a busy road, the
 * second half the sounds of a quiet one (see Transport::playSound()).
 */
void
Sound::parseManifest() {
  const std::string manifestKey = "sounds/sounds.xml";
  const std::vector<uint8_t>* bytes = assets::get(manifestKey);
  if(!bytes || bytes->empty()) {
    fmt::println(stderr,
      "error: the sound manifest {} could not be read", manifestKey);
    return;
  }

  xmlpp::TextReader reader(
    reinterpret_cast<const char*>(bytes->data()), bytes->size());
  if(!reader.read()) {
    fmt::println(stderr, "error: the sound manifest {} is empty", manifestKey);
    return;
  }
  while(reader.get_node_type() != xmlpp::TextReader::NodeType::Element) {
    if(!reader.next()) {
      fmt::println(stderr,
        "error: the sound manifest {} does not contain XML data", manifestKey);
      return;
    }
  }

  // The state of the <group> that is being read.
  std::vector<ResourceGroup*> resGrpVec;
  std::vector<std::string> groupFiles;
  bool inGroup = false;
  int groupDepth = -1;

  if(!reader.is_empty_element())
  while(reader.read()) {
    const xmlpp::TextReader::NodeType nodeType = reader.get_node_type();
    if(nodeType == xmlpp::TextReader::NodeType::EndElement) {
      // The end of a </group> tag.
      if(inGroup && reader.get_name() == "group") {
        finishGroup(resGrpVec, groupFiles);
        inGroup = false;
      }
      continue;
    }
    if(nodeType != xmlpp::TextReader::NodeType::Element) {
      continue;
    }

    const int depth = reader.get_depth();
    const xmlpp::ustring element = reader.get_name();

    // A node that is not deeper than the <group> itself ends the group.
    // (This is the fallback for the case that the reader does not report
    // the end tags.)
    if(inGroup && depth <= groupDepth) {
      finishGroup(resGrpVec, groupFiles);
      inGroup = false;
    }

    if(element == "group") {
      inGroup = true;
      groupDepth = depth;
      resGrpVec.clear();
      groupFiles.clear();
      continue;
    }
    if(element == "resourceID") {
      std::string resName;

      while(reader.move_to_next_attribute()) {
        xmlpp::ustring name = reader.get_name();
        xmlpp::ustring value = reader.get_value();
        if(name == "name")
          resName = xmlParse<std::string>(value);
        else
          unexpectedXmlAttribute(reader);
      }
      reader.move_to_element();

      if(resName.empty())
        missingXmlAttribute(reader, "name");

      auto it = ResourceGroup::resMap.find(resName);
      if(it == ResourceGroup::resMap.end()) {
        fmt::println(stderr,
          "warning: unknown resourceID in sounds.xml: {}", resName);
      }
      else {
        if(it->second->sounds_loaded) //could crash if game is already running
          fmt::println(stderr,
            "warning: duplicate resourceID in sounds.xml: {}", resName);
        resGrpVec.push_back(it->second);
      }
      continue;
    }
    if(element == "sound") {
      std::string file;

      while(reader.move_to_next_attribute()) {
        xmlpp::ustring name = reader.get_name();
        xmlpp::ustring value = reader.get_value();
        if(name == "file")
          file = xmlParse<std::string>(value);
        else
          unexpectedXmlAttribute(reader);
      }
      reader.move_to_element();

      if(file.empty())
        missingXmlAttribute(reader, "file");

      if(inGroup)
        groupFiles.push_back(file);
      else
        addGlobalSound(file);
      continue;
    }
  }

  // The last group of the manifest.
  if(inGroup)
    finishGroup(resGrpVec, groupFiles);

  manifestParsed = true;

  // The index of the slots has to be built after the parsing: the vectors
  // of the slots may still grow while the manifest is read.
  buildSlotIndex();

  // The sounds of the global scope are needed right away (the click sound
  // of the menu), so they are fetched first.
  for(auto& entry : waves)
    requestSlots(entry.second);
}

/*
 * Add a file of the global scope to the table of the global sounds.
 */
void
Sound::addGlobalSound(const std::string& file) {
  SoundSlot slot;
  slot.key = "sounds/" + file;
  waves[getIdName(file)].push_back(slot);
}

/*
 * Finish the current <group> of the manifest.
 *
 * The files of a group with a resourceID belong to that resource group;
 * the files of a group without one belong to the global scope.
 */
void
Sound::finishGroup(const std::vector<ResourceGroup*>& resources,
  const std::vector<std::string>& files) {
  if(resources.empty()) {
    // A group without a resourceID belongs to the global scope.
    for(const std::string& file : files)
      addGlobalSound(file);
    return;
  }

  for(ResourceGroup* group : resources) {
    // The chunk list has to have the same size and the same order as the
    // list of the manifest: the sound of a busy road is the first half of
    // the list, the sound of a quiet road the second half.
    group->chunks.assign(files.size(), nullptr);
    group->sounds_loaded = true;

    std::vector<SoundSlot>& slots = groupSounds[group];
    slots.clear();
    slots.reserve(files.size());
    for(const std::string& file : files) {
      SoundSlot slot;
      slot.key = "sounds/" + file;
      slots.push_back(slot);
    }
  }
}

/*
 * Build the index of the slots that use a certain file.
 *
 * A file can be used by more than one sound: "Seagulls.wav" belongs to the
 * water and to the harbour, for example.  The file is only fetched and
 * decoded once; the decoded sound is shared by all the slots.
 */
void
Sound::buildSlotIndex() {
  slotsByKey.clear();
  for(auto& entry : waves) {
    for(SoundSlot& slot : entry.second)
      slotsByKey[slot.key].push_back(SlotRef{&slot, nullptr, 0});
  }
  for(auto& entry : groupSounds) {
    std::vector<SoundSlot>& slots = entry.second;
    for(std::size_t i = 0; i < slots.size(); i++)
      slotsByKey[slots[i].key].push_back(SlotRef{&slots[i], entry.first, i});
  }
}

/*
 * Fetch the files of the slots that have not been requested yet.
 *
 * The method is idempotent: a file is only fetched once.
 */
void
Sound::requestSlots(std::vector<SoundSlot>& slots) {
  for(SoundSlot& slot : slots) {
    if(slot.requested)
      continue;
    slot.requested = true;

    if(!assets::exists(slot.key)) {
      // The file is not in the manifest: it does not exist.  Requesting it
      // would only produce a 404.
      fmt::println(stderr,
        "warning: the sound {} does not exist and is skipped", slot.key);
      continue;
    }

    assets::request(slot.key);
    assets::whenSettled(slot.key, [this, key = slot.key]() {
      if(alive && !*alive) return;
      decodeSound(key);
    });
  }
}

/*
 * Decode a sound file that has arrived and hand it to its slots.
 */
void
Sound::decodeSound(const std::string& key) {
  auto decodedIt = decoded.find(key);
  if(decodedIt != decoded.end()) {
    // The file has already been decoded (it belongs to more than one
    // sound).
    assignSound(key, decodedIt->second);
    return;
  }

  if(!mixer) {
    // There is no audio device (e.g. in a headless browser): the game runs
    // without sound.  The bytes are not needed any more.
    assets::release(key);
    return;
  }

  MIX_Audio* audio = nullptr;
  const std::vector<uint8_t>* bytes = assets::get(key);
  if(bytes && !bytes->empty()) {
    SDL_IOStream* io = SDL_IOFromConstMem(bytes->data(), bytes->size());
    if(io) {
      // MIX_LoadAudio_IO() copies the file into the mixer, so the bytes can
      // be released as soon as it returns.
      audio = MIX_LoadAudio_IO(mixer, io, /*predecode=*/true, /*closeio=*/true);
      if(!audio)
        fmt::println(stderr, "warning: failed to decode the sound {}: {}",
          key, SDL_GetError());
    }
    else {
      fmt::println(stderr, "warning: failed to read the sound {}", key);
    }
  }
  else {
    fmt::println(stderr, "warning: the sound {} could not be loaded", key);
  }

  // The mixer has its own copy of the data now.
  assets::release(key);

  if(!audio)
    return;

  decoded[key] = audio;
  assignSound(key, audio);
}

/*
 * Hand a decoded sound to all the slots that use the file.
 */
void
Sound::assignSound(const std::string& key, MIX_Audio* audio) {
  auto it = slotsByKey.find(key);
  if(it == slotsByKey.end())
    return;
  for(const SlotRef& ref : it->second) {
    ref.slot->audio = audio;
    if(ref.group && ref.index < ref.group->chunks.size())
      ref.group->chunks[ref.index] = audio;
  }
}

/*
 * Fetch the manifest of the sound effects and the effects of the global
 * scope.
 *
 * Has to be called after assets::init(): the constructor of the Sound
 * object runs before the asset layer exists.
 */
void
Sound::loadAssets() {
  if(assetsRequested)
    return;
  assetsRequested = true;

  const std::string manifestKey = "sounds/sounds.xml";
  assets::request(manifestKey);
  assets::whenSettled(manifestKey, [this, manifestKey]() {
    if(alive && !*alive) return;
    try {
      parseManifest();
    }
    catch(const std::exception& e) {
      fmt::println(stderr,
        "error: the sound manifest {} could not be parsed: {}", manifestKey, e.what());
    }
  });
}

 /*
 * Load music theme from subfolder of 'music/'.
 */
void Sound::loadMusicTheme() {
  std::filesystem::path musicDir = getConfig()->appDataDir.get() / "music";
  //Reset track counter:
  totalTracks=0;
  playlist.clear();
  //Get the current music theme
  std::string theme = getConfig()->musicTheme.get();
  std::filesystem::path themeDir = musicDir / theme;
  std::filesystem::path xml_name = themeDir / (theme + ".xml");

  if(!std::filesystem::is_regular_file(xml_name))
    throw std::runtime_error(
      std::string("could not load music theme: " + theme));

  //Get the number of songs
  xmlpp::TextReader reader(xml_name.string());
  if(!reader.read())
    throw std::runtime_error(fmt::format("file is empty: {}", xml_name));
  while(reader.get_node_type() != xmlpp::TextReader::NodeType::Element) {
    if(!reader.next())
      throw std::runtime_error(
        fmt::format("file doesn't contain XML data: {}", xml_name));
  }

  if(!reader.is_empty_element() && reader.read())
  while(reader.get_node_type() != xmlpp::TextReader::NodeType::EndElement) {
    if(reader.get_node_type() != xmlpp::TextReader::NodeType::Element) {
      reader.next();
      continue;
    }
    xmlpp::ustring element = reader.get_name();

    if(element == "song") {
      std::string title;
      std::filesystem::path filename;
      float lowest_tech_level = 0.0;
      float highest_tech_level = 10000.0;

      while(reader.move_to_next_attribute()) {
        xmlpp::ustring name = reader.get_name();
        xmlpp::ustring value = reader.get_value();
        if(name == "title")
          title = xmlParse<std::string>(value);
        else if(name == "filename")
          filename = themeDir / xmlParse<std::filesystem::path>(value);
        else if(name == "highest-tech-level")
          highest_tech_level = xmlParse<float>(value);
        else if(name == "lowest-tech-level")
          lowest_tech_level = xmlParse<float>(value);
        else
          unexpectedXmlAttribute(reader);
      }
      reader.move_to_element();

      song tempSong;
      tempSong.title = title;
      tempSong.filename = filename;
      tempSong.trackNumber = totalTracks;
      tempSong.lowestTechLevel = lowest_tech_level;
      if(highest_tech_level == 0)
        highest_tech_level = 10 * MAX_TECH_LEVEL;
      tempSong.highestTechLevel = highest_tech_level;

      playlist.push_back(tempSong);
      totalTracks++;
    }
    else {
      unexpectedXmlElement(reader);
    }
    reader.next();
  }

  while(reader.next()) {
    if(reader.get_node_type() != xmlpp::TextReader::NodeType::Element)
      continue;
    unexpectedXmlElement(reader);
  }
}

Sound::Sound()
    : currentMusic(0)
{
    assert( soundPtr == 0);
    soundPtr = this;
    alive = std::make_shared<bool>(true);

    //Load Sound
    audioOpen = false;
    if (!MIX_Init()) {
      SDL_Log("MIX_Init failed: %s", SDL_GetError());
    }
    /* Open the audio device */
    mixer = MIX_CreateMixerDevice(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, NULL);
    if (!mixer) {
        // No audio device (e.g. in a headless browser): the game still runs,
        // just without sound.
        fprintf(stderr, "Couldn't open audio: %s\n", SDL_GetError());
        return;
    }
    audioOpen = true;
    // NOTE: the sound effects are not loaded here.  They are fetched from
    // the web server when they are needed, see loadAssets().

    musicTrack = MIX_CreateTrack(mixer);
    soundTrack = MIX_CreateTrack(mixer);

    setMusicVolume(getConfig()->musicVolume.get());
    setSoundVolume(getConfig()->soundVolume.get());

    totalTracks = 0;
    loadMusicTheme();

    //'totalTracks' gets too high value in while loop. Let's fix it.
    totalTracks = totalTracks-1;

    //Load background music.
    //First check if there really is something in playlist to prevent crashing
    if(!playlist.empty()) {
        currentTrack = playlist[0];
    }
    playMusic();
    MIX_SetTrackStoppedCallback(musicTrack, musicHalted, NULL);
}

Sound::~Sound()
{
    if(alive)
        *alive = false;

    if(currentMusic)
        MIX_DestroyAudio(currentMusic);

    if( soundPtr == this )
    {
        soundPtr = 0;
    }
    // Every file is decoded only once, so every sound is destroyed only
    // once, even if it belongs to more than one sound.
    for (std::map<std::string,MIX_Audio*>::iterator i = decoded.begin();
      i != decoded.end(); i++)
    {
        MIX_DestroyAudio( i->second );
    }
    decoded.clear();
    if ( audioOpen ) {
        MIX_DestroyMixer(NULL);
        audioOpen = false;
    }
}

/*
 *  Playback an Audio-Effect.
 *  Name is the Name of an Audiofile from sounds/ minus .wav
 *  and without trailing Numbers. If there are eg.
 *  beep1.wav, beep2.wav, beep3.wav
 *  playSound( "beep" ) would pick one of the three Files randomly
 */
void
Sound::playSound(const std::string& name) {
  if(!getConfig()->soundEnabled.get()) {
    return;
  }
  if(!audioOpen) {
    return;
  }

  auto it = waves.find(name);
  if(it == waves.end()) {
    if(manifestParsed)
      std::cout << "Couldn't find audio file '" << name << "'" << std::endl;
    return;
  }

  // The files are fetched on demand.  If they have not arrived yet, this
  // sound is skipped -- it is not played later, because the simulation
  // asks for a sound very often and a delayed playback would produce a
  // whole bunch of them at once.
  requestSlots(it->second);

  std::vector<MIX_Audio*> ready;
  for(const SoundSlot& slot : it->second) {
    if(slot.audio)
      ready.push_back(slot.audio);
  }
  if(ready.empty()) {
    return;
  }

  playASound(ready[rand() % ready.size()]);
}

void
Sound::playSound(const MapTile& tile) {
  ResourceGroup* resourceGroup;
  if(tile.reportingConstruction)
    resourceGroup = tile.reportingConstruction->soundGroup;
  else
    resourceGroup = tile.getTileResourceGroup();
  if(!resourceGroup)
    return;

  // The sounds of the group are fetched on demand.
  requestGroupSounds(resourceGroup);

  const std::vector<MIX_Audio*>& chunks = resourceGroup->chunks;
  if(chunks.empty())
    return;

  // Only the sounds that have arrived can be played.
  std::vector<MIX_Audio*> ready;
  for(MIX_Audio* chunk : chunks) {
    if(chunk)
      ready.push_back(chunk);
  }
  if(ready.empty()) {
    return;
  }

  playASound(ready[rand() % ready.size()]);
}

/*
 *  Request the sounds of a resource group.
 *
 *  The files of the group are fetched the first time the group is used.
 *  The method is idempotent.
 */
void
Sound::requestGroupSounds(ResourceGroup* group) {
  if(!group)
    return;
  auto it = groupSounds.find(group);
  if(it == groupSounds.end())
    return;
  requestSlots(it->second);
}

void Sound::playASound(MIX_Audio *chunk) {
  // The sound has not arrived yet (or it could not be decoded).
  if(!chunk)
    return;
  if(!getConfig()->soundEnabled.get())
    return;
  if(!audioOpen)
    return;
  MIX_SetTrackGain(soundTrack, .01f * getConfig()->soundVolume.get());
  MIX_SetTrackAudio(soundTrack, chunk);
  MIX_PlayTrack(soundTrack, 0);
}


/*
 * Get ID-String for a given Filename.
 */
std::string
Sound::getIdName(const std::string& filename)
{
    std::string::size_type pos = filename.find_first_of(".0123456789");

    return filename.substr(0, pos);
}

void
Sound::musicHalted(void *userdate, MIX_Track *track)
{
  getSound()->changeTrack(NEXT_OR_FIRST_TRACK);
  //FIXME: options menu song entry doesn't update while song changes.
}


/*
 * Change backround music.
 * Possible variables can be found from Sound.hpp: enum musicTransport
 * Currently there are three of them: NEXT_TRACK, NEXT_OR_FIRST_TRACK, PREV_TRACK
 * Sould be self-explanatory.
 */
void
Sound::changeTrack(MusicTransport command)
{

    //Something may gone wrong in the initialization:
    if(playlist.empty())
        return;

    switch(command) {
        case NEXT_TRACK:
            if (currentTrack.trackNumber+1 <= totalTracks) {
                currentTrack=playlist[currentTrack.trackNumber+1];
                playMusic();
            }
            break;

        case NEXT_OR_FIRST_TRACK:
            if (currentTrack.trackNumber+1 <= totalTracks) {
                currentTrack=playlist[currentTrack.trackNumber+1];
                playMusic();
            } else {
                //Jump to the beginning
                currentTrack=playlist[0];
                playMusic();
            }
            break;

        case PREV_TRACK:
            if (currentTrack.trackNumber > 0) {
                currentTrack=playlist[currentTrack.trackNumber-1];
                playMusic();
            } else {
                //Jump to the beginning
                currentTrack=playlist[0];
                playMusic();
            }
            break;
    }

}


void
Sound::playMusic()
{
    if(!audioOpen)
        return;

    if(getConfig()->musicEnabled.get()) {

        if(currentMusic)
        {
            if(MIX_TrackPlaying(musicTrack))
            {   MIX_DestroyAudio(currentMusic);}
            currentMusic = 0;
        }

        //Check if current track is allowed at this tech level
        //This calculates the right tech_level and rounds it by one decimal.
        float current_tech = tech_level * (float)100 / MAX_TECH_LEVEL;
        current_tech = round(current_tech*10)/10;

        if(current_tech < currentTrack.lowestTechLevel
          || current_tech > currentTrack.highestTechLevel
        ) {
            //std::cerr << "Next track is " << currentTrack.title
            //<< " and it's tech level prerequisites range from "
            //<< currentTrack.lowestTechLevel << " to " << currentTrack.highestTechLevel << "." << std::endl;
            //std::cerr << "Current tech level is " << current_tech << "." << std::endl;
            changeTrack(NEXT_OR_FIRST_TRACK);
            return;
        }

        currentMusic = MIX_LoadAudio(NULL, currentTrack.filename.string().c_str(), false);
        if(currentMusic == 0) {
            std::cerr << "Couldn't load music file '"
                << currentTrack.filename << "': "
                << SDL_GetError() << std::endl;
            return;
        }

        MIX_SetTrackAudio(musicTrack, currentMusic);
        MIX_PlayTrack(musicTrack, 0);
    }
}

void
Sound::enableMusic(bool enabled) {
  bool old = getConfig()->musicEnabled.get();
  getConfig()->musicEnabled.trySet(enabled);

  if(old == enabled)
    return;

  if(!audioOpen)
    return;

  if(enabled) {
    playMusic();
  } else {
    if(MIX_TrackPlaying(musicTrack)) {
      MIX_StopTrack(musicTrack, MIX_TrackMSToFrames(musicTrack, 1000));
    }
  }
}

void
Sound::setMusicVolume(int vol)
{
    assert(vol >= 0 && vol <= 100);
    getConfig()->musicVolume.trySet(vol);
    float volvalue = .01f * vol;
    MIX_SetTrackGain(musicTrack, volvalue);
}

void
Sound::setSoundVolume(int vol)
{
    assert(vol >= 0 && vol <= 100);
    getConfig()->soundVolume.trySet(vol);
    float volvalue = .01f * vol;
    MIX_SetTrackGain(soundTrack, volvalue);
}


/** @file lincity-ng/Sound.cpp */
