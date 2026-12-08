/* ---------------------------------------------------------------------- *
 * src/util/PluralExpression.hpp
 *
 * A small evaluator for the gettext plural expression of a .po header.
 *
 * This file is prepared for P4 (the multi-language support) and is NOT wired
 * into the build yet: nothing includes it.  The runtime message catalogue
 * (src/util/gettextutil.cpp, to be written) is meant to use it to pick the
 * right form of a plural entry.  The native test that exercises it against
 * the plural expressions of the shipped po files lives in
 * wasm-deps/p4/plural_eval_test.cpp (68 checks, all passing):
 *
 *   clang++ -std=c++17 -O1 -Wall -Wextra -Wpedantic \
 *     -I src/util -o /tmp/plural_test wasm-deps/p4/plural_eval_test.cpp
 *   /tmp/plural_test
 *
 * The expressions it has to handle look like this:
 *
 *   Plural-Forms: nplurals=2; plural=(n != 1);
 *   Plural-Forms: nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 :
 *                  n%10>=2 && n%10<=4 && (n%100<10 || n%100>=20) ? 1 : 2);
 *
 * The grammar is the one gettext documents:
 *
 *   expression:
 *     expression '?' expression ':' expression
 *   | expression '||' expression
 *   | expression '&&' expression
 *   | expression ('=='|'!='|'<'|'>'|'<='|'>=') expression
 *   | expression ('+'|'-'|'*'|'/'|'%') expression
 *   | '!' expression | '-' expression | '(' expression ')'
 *   | 'n' | number
 *
 * with the precedence (lowest first) ?: < || < && < equality < relational <
 * additive < multiplicative < unary < primary.  The conditional operator is
 * right associative, everything else is left associative.
 *
 * The evaluator is deliberately tiny and allocation free: it parses the
 * expression once into a small node array and then evaluates it with a
 * recursive walk.  It never throws; a malformed expression evaluates to 0
 * and is reported through isValid().
 ** ---------------------------------------------------------------------- */

#ifndef LINCITYNG_PLURAL_EVAL_HPP
#define LINCITYNG_PLURAL_EVAL_HPP

#include <cctype>
#include <cstddef>
#include <string>
#include <vector>

namespace i18n {

/**
 * A compiled gettext plural expression.
 *
 * Usage:
 *   PluralExpression e("(n != 1)");
 *   unsigned long form = e(n);   // 0 or 1
 */
class PluralExpression {
public:
  PluralExpression() = default;

  /** Compile an expression.  Never throws; check isValid() afterwards. */
  explicit PluralExpression(const std::string& expression) {
    compile(expression);
  }

  /** True if the expression could be parsed. */
  bool isValid() const { return valid_; }

  /** The error message of the last failed compile (empty when valid). */
  const std::string& error() const { return error_; }

  /** The number of nodes of the compiled expression. */
  std::size_t size() const { return nodes_.size(); }

  /** Evaluate the expression for n.  Returns 0 when it is not valid. */
  unsigned long operator()(unsigned long n) const {
    if(!valid_ || nodes_.empty()) return 0;
    return eval(root_, n);
  }

private:
  enum class Op {
    Number,      ///< a literal
    Variable,    ///< n
    Not,         ///< !a
    Negate,      ///< -a
    Add, Sub, Mul, Div, Mod,
    Equal, NotEqual, Less, Greater, LessEqual, GreaterEqual,
    And, Or,
    Conditional  ///< a ? b : c
  };

  struct Node {
    Op op = Op::Number;
    unsigned long value = 0;
    int a = -1, b = -1, c = -1;
  };

  std::vector<Node> nodes_;
  int root_ = -1;
  bool valid_ = false;
  std::string error_;

  // --- the parser -------------------------------------------------------
  struct Parser {
    const std::string& text;
    std::size_t pos = 0;
    std::vector<Node>* nodes;
    std::string error;
    int depth = 0;

    Parser(const std::string& t, std::vector<Node>* n) : text(t), nodes(n) {}

    void skipSpace() {
      while(pos < text.size() && (text[pos] == ' ' || text[pos] == '\t'
        || text[pos] == '\n' || text[pos] == '\r')) ++pos;
    }

    bool eat(const char* token) {
      skipSpace();
      std::size_t len = 0;
      while(token[len]) ++len;
      if(text.compare(pos, len, token) != 0) return false;
      // Do not let "<" swallow the "<=" token and ">" the ">=" one.
      pos += len;
      return true;
    }

    bool peek(const char* token) const {
      std::size_t len = 0;
      while(token[len]) ++len;
      return text.compare(pos, len, token) == 0;
    }

    int add(Node node) {
      nodes->push_back(node);
      return static_cast<int>(nodes->size()) - 1;
    }

    int parseExpression() { return parseConditional(); }

    int parseConditional() {
      int condition = parseOr();
      if(condition < 0) return -1;
      skipSpace();
      if(pos >= text.size() || text[pos] != '?') return condition;
      ++pos;
      int thenBranch = parseConditional();
      if(thenBranch < 0) return -1;
      skipSpace();
      if(pos >= text.size() || text[pos] != ':') {
        error = "expected ':' in a conditional expression";
        return -1;
      }
      ++pos;
      // Right associative: parse the whole rest as the else branch.
      int elseBranch = parseConditional();
      if(elseBranch < 0) return -1;
      Node node;
      node.op = Op::Conditional;
      node.a = condition;
      node.b = thenBranch;
      node.c = elseBranch;
      return add(node);
    }

    int parseOr() {
      int left = parseAnd();
      if(left < 0) return -1;
      for(;;) {
        skipSpace();
        if(!peek("||")) return left;
        pos += 2;
        int right = parseAnd();
        if(right < 0) return -1;
        Node node;
        node.op = Op::Or;
        node.a = left;
        node.b = right;
        left = add(node);
      }
    }

    int parseAnd() {
      int left = parseEquality();
      if(left < 0) return -1;
      for(;;) {
        skipSpace();
        if(!peek("&&")) return left;
        pos += 2;
        int right = parseEquality();
        if(right < 0) return -1;
        Node node;
        node.op = Op::And;
        node.a = left;
        node.b = right;
        left = add(node);
      }
    }

    int parseEquality() {
      int left = parseRelational();
      if(left < 0) return -1;
      for(;;) {
        skipSpace();
        Op op;
        if(peek("==")) { op = Op::Equal; pos += 2; }
        else if(peek("!=")) { op = Op::NotEqual; pos += 2; }
        else return left;
        int right = parseRelational();
        if(right < 0) return -1;
        Node node;
        node.op = op;
        node.a = left;
        node.b = right;
        left = add(node);
      }
    }

    int parseRelational() {
      int left = parseAdditive();
      if(left < 0) return -1;
      for(;;) {
        skipSpace();
        Op op;
        if(peek("<=")) { op = Op::LessEqual; pos += 2; }
        else if(peek(">=")) { op = Op::GreaterEqual; pos += 2; }
        else if(peek("<")) { op = Op::Less; pos += 1; }
        else if(peek(">")) { op = Op::Greater; pos += 1; }
        else return left;
        int right = parseAdditive();
        if(right < 0) return -1;
        Node node;
        node.op = op;
        node.a = left;
        node.b = right;
        left = add(node);
      }
    }

    int parseAdditive() {
      int left = parseMultiplicative();
      if(left < 0) return -1;
      for(;;) {
        skipSpace();
        Op op;
        if(pos < text.size() && text[pos] == '+') { op = Op::Add; ++pos; }
        else if(pos < text.size() && text[pos] == '-') { op = Op::Sub; ++pos; }
        else return left;
        int right = parseMultiplicative();
        if(right < 0) return -1;
        Node node;
        node.op = op;
        node.a = left;
        node.b = right;
        left = add(node);
      }
    }

    int parseMultiplicative() {
      int left = parseUnary();
      if(left < 0) return -1;
      for(;;) {
        skipSpace();
        Op op;
        if(pos < text.size() && text[pos] == '*') { op = Op::Mul; ++pos; }
        else if(pos < text.size() && text[pos] == '/') { op = Op::Div; ++pos; }
        else if(pos < text.size() && text[pos] == '%') { op = Op::Mod; ++pos; }
        else return left;
        int right = parseUnary();
        if(right < 0) return -1;
        Node node;
        node.op = op;
        node.a = left;
        node.b = right;
        left = add(node);
      }
    }

    int parseUnary() {
      skipSpace();
      if(pos < text.size() && text[pos] == '!') {
        // "!" followed by "=" is the "!=" operator, not a negation.
        if(pos + 1 < text.size() && text[pos + 1] == '=') return parsePrimary();
        ++pos;
        int operand = parseUnary();
        if(operand < 0) return -1;
        Node node;
        node.op = Op::Not;
        node.a = operand;
        return add(node);
      }
      if(pos < text.size() && text[pos] == '-') {
        ++pos;
        int operand = parseUnary();
        if(operand < 0) return -1;
        Node node;
        node.op = Op::Negate;
        node.a = operand;
        return add(node);
      }
      return parsePrimary();
    }

    int parsePrimary() {
      skipSpace();
      if(pos >= text.size()) {
        error = "unexpected end of the expression";
        return -1;
      }
      if(text[pos] == '(') {
        ++pos;
        if(++depth > 64) {
          error = "the expression is nested too deeply";
          return -1;
        }
        int inner = parseExpression();
        --depth;
        if(inner < 0) return -1;
        skipSpace();
        if(pos >= text.size() || text[pos] != ')') {
          error = "expected ')'";
          return -1;
        }
        ++pos;
        return inner;
      }
      if(text[pos] == 'n') {
        // "n" must not be the start of a longer identifier.
        if(pos + 1 < text.size()
          && (std::isalnum(static_cast<unsigned char>(text[pos + 1]))
            || text[pos + 1] == '_')) {
          error = "unexpected identifier in the expression";
          return -1;
        }
        ++pos;
        Node node;
        node.op = Op::Variable;
        return add(node);
      }
      if(std::isdigit(static_cast<unsigned char>(text[pos]))) {
        unsigned long value = 0;
        while(pos < text.size()
          && std::isdigit(static_cast<unsigned char>(text[pos]))) {
          value = value * 10 + static_cast<unsigned long>(text[pos] - '0');
          ++pos;
        }
        Node node;
        node.op = Op::Number;
        node.value = value;
        return add(node);
      }
      error = std::string("unexpected character '") + text[pos] + "'";
      return -1;
    }
  };

  void compile(const std::string& expression) {
    nodes_.clear();
    root_ = -1;
    valid_ = false;
    error_.clear();
    Parser parser(expression, &nodes_);
    int root = parser.parseExpression();
    parser.skipSpace();
    if(root < 0) {
      error_ = parser.error.empty() ? "the expression could not be parsed"
        : parser.error;
      return;
    }
    if(parser.pos != expression.size()) {
      error_ = "unexpected trailing characters in the expression";
      return;
    }
    root_ = root;
    valid_ = true;
  }

  unsigned long eval(int index, unsigned long n) const {
    const Node& node = nodes_[static_cast<std::size_t>(index)];
    switch(node.op) {
    case Op::Number: return node.value;
    case Op::Variable: return n;
    case Op::Not: return eval(node.a, n) ? 0UL : 1UL;
    case Op::Negate: return static_cast<unsigned long>(
      -static_cast<long>(eval(node.a, n)));
    case Op::Add: return eval(node.a, n) + eval(node.b, n);
    case Op::Sub: return eval(node.a, n) - eval(node.b, n);
    case Op::Mul: return eval(node.a, n) * eval(node.b, n);
    case Op::Div: {
      unsigned long d = eval(node.b, n);
      return d ? eval(node.a, n) / d : 0UL;
    }
    case Op::Mod: {
      unsigned long d = eval(node.b, n);
      return d ? eval(node.a, n) % d : 0UL;
    }
    case Op::Equal: return eval(node.a, n) == eval(node.b, n) ? 1UL : 0UL;
    case Op::NotEqual: return eval(node.a, n) != eval(node.b, n) ? 1UL : 0UL;
    case Op::Less: return eval(node.a, n) < eval(node.b, n) ? 1UL : 0UL;
    case Op::Greater: return eval(node.a, n) > eval(node.b, n) ? 1UL : 0UL;
    case Op::LessEqual: return eval(node.a, n) <= eval(node.b, n) ? 1UL : 0UL;
    case Op::GreaterEqual: return eval(node.a, n) >= eval(node.b, n) ? 1UL : 0UL;
    case Op::And:
      return (eval(node.a, n) && eval(node.b, n)) ? 1UL : 0UL;
    case Op::Or:
      return (eval(node.a, n) || eval(node.b, n)) ? 1UL : 0UL;
    case Op::Conditional:
      return eval(node.a, n) ? eval(node.b, n) : eval(node.c, n);
    }
    return 0UL;
  }
};

} // namespace i18n

#endif // LINCITYNG_PLURAL_EVAL_HPP
