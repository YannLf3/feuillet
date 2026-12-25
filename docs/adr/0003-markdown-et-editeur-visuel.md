# ADR 0003 — Stocker du Markdown, écrire visuellement

**Statut** : acceptée.

## Contexte
Le guide demande un éditeur Markdown. Le cadrage et les maquettes demandent d'écrire sans connaître la syntaxe.

## Décision
L'éditeur est visuel par défaut (Tiptap). Le texte est converti et stocké en Markdown. À la lecture, `marked` puis DOMPurify produisent le HTML.

## Alternatives écartées
- **Stocker du HTML** : il faudrait faire confiance à ce qui est en base, et l'export serait moins lisible.
- **Stocker le format JSON de l'éditeur** : les textes dépendraient d'une bibliothèque.
- **Markdown seul** : exclut le persona écrivain.

## Conséquences
- Un tableau, une image ou du HTML ne survivrait pas à l'éditeur visuel. Un tel texte s'ouvre donc en mode Markdown.
- Les images deviennent des liens, et un titre de niveau 1 devient un niveau 2 : la page garde un seul `h1`.
- L'éditeur pèse environ 150 Ko compressés, sur sa seule page.
