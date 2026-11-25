// Compare blocks before MathJax and Mermaid transform them. Only commit live
// DOM changes once the owning preview transition has won.
(function (root) {
    function matchesChildren(target, nodes) {
        return target.childNodes.length === nodes.length &&
            nodes.every((node, i) => node === target.childNodes[i]);
    }

    function prepare(target, staging, previous) {
        const keys = Array.from(staging.childNodes, node =>
            node.nodeType === 1 ? node.outerHTML : node.nodeType + ':' + node.nodeValue);
        const oldNodes = Array.from(target.childNodes);
        let first = 0;
        let suffix = 0;
        if (previous && matchesChildren(target, previous.nodes)) {
            const old = previous.keys;
            const limit = Math.min(old.length, keys.length);
            while (first < limit && old[first] === keys[first]) {
                staging.firstChild.remove();
                first++;
            }
            while (suffix < limit - first && old[old.length - suffix - 1] === keys[keys.length - suffix - 1]) {
                staging.lastChild.remove();
                suffix++;
            }
        }
        return {
            canCommit: () => !(first || suffix) || matchesChildren(target, oldNodes),
            commit() {
                const end = oldNodes.length - suffix;
                if (first || suffix) {
                    for (let i = first; i < end; i++) oldNodes[i].remove();
                } else {
                    target.replaceChildren();
                }
                const anchor = oldNodes[end] || null;
                const fragment = target.ownerDocument.createDocumentFragment();
                while (staging.firstChild) fragment.appendChild(staging.firstChild);
                target.insertBefore(fragment, anchor);
                const nodes = Array.from(target.childNodes);
                // Some enrichers expand a single block into several siblings.
                return nodes.length === keys.length ? { nodes, keys } : null;
            }
        };
    }
    root.NightOwlPreviewBlocks = { prepare };
})(window);
