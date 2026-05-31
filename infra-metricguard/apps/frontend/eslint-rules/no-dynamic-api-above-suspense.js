"use strict";

const DYNAMIC_CALLEES = new Set(["cookies", "headers", "auth", "getServerSession"]);

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Block dynamic Next.js APIs above a <Suspense> boundary (causes silent PPR downgrade)",
    },
    messages: {
      dynamicAboveSuspense:
        "Dynamic API '{{name}}' called above a <Suspense> boundary in this module — silent PPR downgrade. Move it INSIDE the Suspense subtree.",
    },
    schema: [],
  },
  create(context) {
    let hasSuspense = false;
    const dynamicCalls = [];
    return {
      JSXOpeningElement(node) {
        if (
          node.name &&
          node.name.type === "JSXIdentifier" &&
          node.name.name === "Suspense"
        ) {
          hasSuspense = true;
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        let name = null;
        if (callee.type === "Identifier") {
          name = callee.name;
        } else if (
          callee.type === "MemberExpression" &&
          callee.property &&
          callee.property.type === "Identifier"
        ) {
          name = callee.property.name;
        }
        if (name && DYNAMIC_CALLEES.has(name)) {
          dynamicCalls.push({ node, name });
        }
      },
      "Program:exit"() {
        if (hasSuspense) {
          for (const { node, name } of dynamicCalls) {
            context.report({
              node,
              messageId: "dynamicAboveSuspense",
              data: { name },
            });
          }
        }
      },
    };
  },
};
