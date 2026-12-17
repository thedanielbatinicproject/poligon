`latex-completions.json` is generated from the completion data of
[LaTeX Workshop](https://github.com/James-Yu/LaTeX-Workshop) (MIT licence), which v2 shipped as
separate files. It is loaded lazily, only when an editor opens.

Shape: `base.m` commands, `base.e` environments, `base.s` math symbols, and `packages.<name>`
with the commands (`m`), environments (`e`) and dependencies (`d`) a package adds. A command
entry is `[name, snippet | 0, detail?]`; snippets use VS Code syntax (`${1:text}`, `$0`).
