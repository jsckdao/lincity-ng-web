/* ---------------------------------------------------------------------- *
 * src/compat/libxml++/parsers/textreader.h
 * This file is part of Lincity-NG.
 *
 * WebAssembly compatibility layer for libxml++ (glibmm).
 *
 * LinCity-NG uses exactly eleven methods of xmlpp::TextReader plus
 * xmlpp::ustring (163 call sites in total).  libxml++ itself is a thin
 * wrapper around libxml2's xmlTextReader API, so this header re-implements
 * the same wrapper on top of plain libxml2 and drops the glibmm dependency.
 *
 * Every method below forwards 1:1 to the corresponding libxml2 function, so
 * the observable behaviour is identical to libxml++ 5.0:
 *
 *   - read()                 -> xmlTextReaderRead()   == 1
 *   - next()                 -> xmlTextReaderNext()   == 1
 *   - get_node_type()        -> xmlTextReaderNodeType()
 *   - get_name()             -> xmlTextReaderConstName()   (NULL -> "")
 *   - get_value()            -> xmlTextReaderConstValue()  (NULL -> "")
 *   - move_to_next_attribute()-> xmlTextReaderMoveToNextAttribute() == 1
 *   - move_to_element()      -> xmlTextReaderMoveToElement() == 1
 *   - is_empty_element()     -> xmlTextReaderIsEmptyElement() == 1
 *   - get_depth()            -> xmlTextReaderDepth()
 *   - get_attribute()        -> xmlTextReaderGetAttribute()  (NULL -> "")
 *   - read_inner_xml()       -> xmlTextReaderReadInnerXml()
 *
 * IMPORTANT SEMANTICS (relied upon by the game code):
 *
 *   * read_inner_xml() expands the current node and returns the serialised
 *     children of that node.  Afterwards the reader has consumed the node's
 *     content, so the usual "read_inner_xml(); next();" idiom advances to the
 *     next sibling.  This is exactly what libxml2's xmlTextReaderReadInnerXml()
 *     does, i.e. what libxml++ does.
 *
 *     Note: after read_inner_xml() get_node_type() still reports Element (not
 *     EndElement) -- that is libxml2's native behaviour and identical to
 *     libxml++.  An EndElement node only shows up when the reader walks over
 *     "</x>" via read().  Game code must not rely on seeing EndElement here.
 *
 *   * get_attribute() returns an EMPTY string when the attribute does not
 *     exist (xmlloadsave.cpp relies on `if(versionStr.empty())`).
 *
 *   * The constructors that create a reader themselves throw
 *     std::runtime_error when the reader cannot be created (missing file,
 *     unreadable memory buffer, ...).
 *
 *   * The TextReader(xmlTextReaderPtr) constructor TAKES OWNERSHIP of the
 *     reader: the destructor calls xmlFreeTextReader().  For a reader that
 *     was created with xmlReaderForIO() this triggers the registered close
 *     callback, which is how the .scn.gz savegames get their gzclose().
 *
 * This header is found through the include path entry <repo>/src/compat, so
 * that the existing `#include <libxml++/parsers/textreader.h>` statements in
 * the sources keep working without any modification.
 *
 * Copyright (C) 2026      LinCity-NG web port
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

#ifndef __LINCITYNG_COMPAT_LIBXMLPP_PARSERS_TEXTREADER_H__
#define __LINCITYNG_COMPAT_LIBXMLPP_PARSERS_TEXTREADER_H__

#include <cstddef>
#include <stdexcept>
#include <string>
#include <utility>

#include <libxml/xmlreader.h>
#include <libxml/xmlstring.h>

#include <libxml++/ustring.h>

namespace xmlpp {

/**
 * Drop-in replacement for libxml++'s xmlpp::TextReader.
 *
 * Not copyable (it owns a libxml2 reader), but movable.
 */
class TextReader {
public:
  /** Node types, mapped 1:1 from libxml2's xmlReaderTypes. */
  enum class NodeType {
    None = 0,
    Element,
    Attribute,
    Text,
    CDATA,
    EntityReference,
    Entity,
    ProcessingInstruction,
    Comment,
    Document,
    DocumentType,
    DocumentFragment,
    Notation,
    Whitespace,
    SignificantWhitespace,
    EndElement,
    EndEntity,
    XmlDeclaration
  };

  /** Read an XML file.  Throws std::runtime_error if it cannot be opened. */
  explicit TextReader(const std::string& path)
    : reader_(nullptr)
  {
    xmlTextReaderPtr reader =
      xmlReaderForFile(path.c_str(), nullptr, XML_PARSE_NONET);
    if(!reader)
      throw std::runtime_error(
        "failed to open XML file for reading: " + path);
    reader_ = reader;
  }

  /** Read an XML document from a memory buffer. */
  TextReader(const char* data, std::size_t size)
    : reader_(nullptr)
  {
    xmlTextReaderPtr reader = xmlReaderForMemory(
      data, static_cast<int>(size), nullptr, nullptr, XML_PARSE_NONET);
    if(!reader)
      throw std::runtime_error(
        "failed to create XML reader from a memory buffer");
    reader_ = reader;
  }

  /** Take ownership of an existing libxml2 reader. */
  explicit TextReader(xmlTextReaderPtr reader)
    : reader_(reader)
  {
    if(!reader_)
      throw std::runtime_error(
        "failed to create XML reader: got a null reader");
  }

  TextReader(const TextReader&) = delete;
  TextReader& operator=(const TextReader&) = delete;

  TextReader(TextReader&& other) noexcept
    : reader_(std::exchange(other.reader_, nullptr))
  { }

  TextReader& operator=(TextReader&& other) noexcept
  {
    if(this != &other) {
      if(reader_)
        xmlFreeTextReader(reader_);
      reader_ = std::exchange(other.reader_, nullptr);
    }
    return *this;
  }

  ~TextReader()
  {
    if(reader_)
      xmlFreeTextReader(reader_);
  }

  /** Advance to the next node.  Returns false at EOF and on error. */
  bool read()
  {
    return xmlTextReaderRead(reader_) == 1;
  }

  /** Move to the next sibling of the current node. */
  bool next()
  {
    return xmlTextReaderNext(reader_) == 1;
  }

  NodeType get_node_type() const
  {
    switch(xmlTextReaderNodeType(reader_)) {
      case XML_READER_TYPE_ELEMENT: return NodeType::Element;
      case XML_READER_TYPE_ATTRIBUTE: return NodeType::Attribute;
      case XML_READER_TYPE_TEXT: return NodeType::Text;
      case XML_READER_TYPE_CDATA: return NodeType::CDATA;
      case XML_READER_TYPE_ENTITY_REFERENCE: return NodeType::EntityReference;
      case XML_READER_TYPE_ENTITY: return NodeType::Entity;
      case XML_READER_TYPE_PROCESSING_INSTRUCTION:
        return NodeType::ProcessingInstruction;
      case XML_READER_TYPE_COMMENT: return NodeType::Comment;
      case XML_READER_TYPE_DOCUMENT: return NodeType::Document;
      case XML_READER_TYPE_DOCUMENT_TYPE: return NodeType::DocumentType;
      case XML_READER_TYPE_DOCUMENT_FRAGMENT: return NodeType::DocumentFragment;
      case XML_READER_TYPE_NOTATION: return NodeType::Notation;
      case XML_READER_TYPE_WHITESPACE: return NodeType::Whitespace;
      case XML_READER_TYPE_SIGNIFICANT_WHITESPACE:
        return NodeType::SignificantWhitespace;
      case XML_READER_TYPE_END_ELEMENT: return NodeType::EndElement;
      case XML_READER_TYPE_END_ENTITY: return NodeType::EndEntity;
      case XML_READER_TYPE_XML_DECLARATION: return NodeType::XmlDeclaration;
      default: return NodeType::None;
    }
  }

  /** The name of the current node.  Empty if the node has no name. */
  ustring get_name() const
  {
    const xmlChar* name = xmlTextReaderConstName(reader_);
    if(!name)
      return ustring();
    return ustring(reinterpret_cast<const char*>(name));
  }

  /** The text value of the current node.  Empty if it has none. */
  ustring get_value() const
  {
    const xmlChar* value = xmlTextReaderConstValue(reader_);
    if(!value)
      return ustring();
    return ustring(reinterpret_cast<const char*>(value));
  }

  /** Move onto the next attribute of the current element. */
  bool move_to_next_attribute()
  {
    return xmlTextReaderMoveToNextAttribute(reader_) == 1;
  }

  /** Move back onto the element that owns the current attribute. */
  bool move_to_element()
  {
    return xmlTextReaderMoveToElement(reader_) == 1;
  }

  /** True if the current element has no children. */
  bool is_empty_element() const
  {
    return xmlTextReaderIsEmptyElement(reader_) == 1;
  }

  /** The depth of the current node in the document tree. */
  int get_depth() const
  {
    return xmlTextReaderDepth(reader_);
  }

  /**
   * The value of an attribute of the current element.
   * Returns an EMPTY string if the attribute does not exist.
   */
  ustring get_attribute(const ustring& name) const
  {
    xmlChar* value = xmlTextReaderGetAttribute(
      reader_, reinterpret_cast<const xmlChar*>(name.c_str()));
    if(!value)
      return ustring();
    ustring result(reinterpret_cast<const char*>(value));
    xmlFree(value);
    return result;
  }

  /**
   * The serialised children of the current node.
   *
   * Afterwards the reader has consumed the node's content, so that a following
   * next() moves on to the next sibling.  This matches libxml++ exactly.
   * get_node_type() keeps reporting Element (see the note at the top).
   */
  ustring read_inner_xml() const
  {
    xmlChar* buffer = xmlTextReaderReadInnerXml(reader_);
    if(!buffer)
      return ustring();
    ustring result(reinterpret_cast<const char*>(buffer));
    xmlFree(buffer);
    return result;
  }

private:
  xmlTextReaderPtr reader_;
};

} // namespace xmlpp

#endif // __LINCITYNG_COMPAT_LIBXMLPP_PARSERS_TEXTREADER_H__
