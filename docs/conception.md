# Conception

> **Décision :** Carnet est un artefact Claude (dossier `artefact/`), pour deux personnes, et non une app Nuxt / Supabase.
> Les parcours et le rôle de l'IA ci-dessous restent valables. Les parties 2, 3, 5 et 6 et `schema-brouillon.sql` décrivent l'ancienne piste, gardée pour mémoire.
>
> Ce qui change :
> - Accès : chacun lit et écrit son espace privé ; l'espace commun est lu par toute personne ayant l'accès « Contributeur », et chacun n'y modifie que ses textes.
> - Pas de chiffrement ajouté par l'app. Le code verrouille l'écran, il ne chiffre pas.
> - Pas d'invitation par code : on partage l'artefact à une seule personne. Pas de notifications.
> - Les règles de la séance à deux (accord des deux, tour de parole) sont tenues par la page, pas par la base.
>
> Test : `node tests/parcours.js` (personnes fictives, IA simulée).

Détail SQL : [`schema-brouillon.sql`](schema-brouillon.sql).

## 1. Le rôle de l'IA

L'IA mène de vraies séances, seul·e ou à deux, avec une méthode et un suivi. Elle travaille comme un·e thérapeute, sans se faire passer pour un·e.

**Ce qu'elle fait**
- Ouvrir la séance, fixer un objectif, creuser, relier à ce qui a déjà été dit, proposer un essai concret, conclure.
- Confronter avec tact : relever une contradiction, demander sa part à chacun, ne pas seulement approuver.
- S'appuyer sur des approches connues : écoute active, communication non violente, cycle « je poursuis / je me retire », réparation après dispute.
- Garder une mémoire d'une séance à l'autre. La personne peut la lire, la corriger et l'effacer.

**Ce qui ne change pas**
- Elle dit qu'elle est une IA et ne se présente jamais comme psychologue ou psychothérapeute (titres protégés en France).
- Ni diagnostic, ni arbitrage, ni intentions prêtées à l'autre. Seul·e avec une personne, elle rappelle qu'elle n'a qu'une version.
- Elle nomme les insultes, menaces, intimidations et violences pour ce qu'elles sont.
- En cas de danger, elle arrête la séance et oriente vers des humains.

L'app reste utilisable avec un·e thérapeute (préparation, notes, PDF) ou sans.

## 2. Schéma de données

```mermaid
erDiagram
  PERSONNE ||--o{ DEPOT : "privé"
  PERSONNE ||--o{ MEMOIRE_IA : "privé"
  PERSONNE ||--o{ REFORMULATION : "privé"
  PERSONNE ||--o{ THEME : "privé"
  PERSONNE ||--o{ SEANCE_PRO : "privé"
  PERSONNE ||--o{ CONSENTEMENT : "privé"
  DEPOT ||--o{ MESSAGE : contient
  DEPOT ||--o{ RECAP : "à la demande"
  RECAP ||--o{ ELEMENT_RECAP : "partageable un par un"
  DEPOT }o--o{ THEME : "fil du temps"
  SEANCE_PRO ||--o{ POINT : "3 max"
  SEANCE_PRO ||--o{ NOTE_APRES : contient
  PERSONNE ||--o{ MEMBRE : est
  COUPLE ||--|{ MEMBRE : "2 max"
  COUPLE ||--o{ SUJET : commun
  COUPLE ||--o{ ACCORD : commun
  COUPLE ||--o{ PAUSE : commun
  COUPLE ||--o{ GRATITUDE : commun
  COUPLE ||--o{ SEANCE_A_DEUX : commun
  SEANCE_A_DEUX ||--|{ ACCORD_PARTICIPATION : "les 2 requis"
  SEANCE_A_DEUX ||--o{ MESSAGE_COMMUN : contient
```

**Partager, c'est copier.** L'élément privé reste privé et une copie est créée dans l'espace commun. L'autre ne reçoit ni la date d'origine, ni un indice qu'il existe autre chose. Le lien entre les deux n'est visible que de son auteur·e.

**Les séances avec un·e pro sont privées**, car une séance individuelle doit pouvoir le rester.

## 3. Qui peut faire quoi (RLS)

| Données | Moi | L'autre | Autres comptes | Non connecté |
|---|---|---|---|---|
| Espace privé, séances avec un·e pro, mémoire de l'IA | tout | rien | rien | rien |
| Espace commun, écrit par moi | lire, modifier, supprimer | lire | rien | rien |
| Espace commun, écrit par l'autre | lire | lire, modifier, supprimer | rien | rien |
| Messages d'une séance à deux | lire, écrire, supprimer les miens | idem pour les siens | rien | rien |
| Clés, code de verrouillage, état de sécurité, invitations | serveur seulement | rien | rien | rien |

- Un message en séance à deux est impossible sans l'accord des deux, redemandé à chaque séance.
- Modifier un accord annule l'acceptation de l'autre.
- L'absence de réponse à un accord s'affiche « proposé ». Il n'y a pas de statut « refusé ».
- Personne ne peut écrire au nom de l'autre, ni au nom de l'IA, ni falsifier une date.
- Si l'un·e quitte l'espace ou supprime son compte, l'espace se ferme avec le même message neutre. Chacun ne voit plus que ce qu'il ou elle a écrit.
- Supprimer un accord ou une séance à deux supprime aussi les réponses de l'autre qui en dépendent.

**Testé :** 36 vérifications passent sur un PostgreSQL 16 jetable, avec une authentification simulée. Elles seront réécrites en tests automatiques permanents, puis rejouées sur Supabase.

### Chiffrement

Chaque personne a sa clé, l'espace commun aussi. Le serveur chiffre avant d'enregistrer, et la base refuse un texte en clair.

- **Protège contre :** une fuite de la base, un accès direct aux tables, l'autre personne.
- **Ne protège pas contre :** quelqu'un qui contrôle le serveur et sa clé principale. Ce n'est pas du chiffrement de bout en bout.
- Après une suppression, les sauvegardes de l'hébergeur gardent les données chiffrées jusqu'à leur expiration. L'app l'indiquera.

## 4. Parcours

Trois onglets : **Moi**, **Nous**, **Séances**. En haut de chaque écran : **Aide** et **Quitter**.

### Arrivée
1. Ce que fait l'app et ce qu'elle n'est pas (un écran).
2. Accord pour enregistrer des données sensibles.
3. Compte par e-mail et mot de passe. Pas de lien de connexion, au cas où la boîte mail est partagée.
4. Code de verrouillage, proposé.
5. **Moi**. L'app fonctionne entièrement sans l'autre.

### Déposer ou faire une séance seul·e
1. « Écrire librement » ou « Séance guidée ».
2. Deux boutons distincts : **Garder pour moi** ou **Envoyer à l'IA**. Le premier envoi demande un accord explicite, retirable à tout moment.
3. L'IA pose une question à la fois.
4. À la fin, rien n'est généré d'office. « Faire un récap » est proposé.

### Récap, puis partage
1. Sept rubriques modifiables. Une rubrique sans matière reste vide.
2. Sur un élément : **Partager**.
3. Aperçu exact de ce que l'autre verra, modifiable.
4. Confirmation : « L'autre pourra le lire. Vous pourrez le retirer, mais pas faire oublier ce qui a été lu. »

### Reformuler
Reproche → « quand… je ressens… j'ai besoin de… » → modifier → garder ou partager. **Refusé en cas de violence ou de menace** : un acte grave ne doit pas être adouci en ressenti.

### Fil du temps
Thèmes qui reviennent, ce qui bouge, ce qui va bien. Des phrases, pas de courbe ni de note. Construit à la demande.

### Inviter l'autre
Code à usage unique, valable 7 jours, transmis par la personne elle-même. Avant l'envoi : « L'autre saura que vous utilisez l'app. »

### Séance guidée à deux
1. L'un·e propose un objectif. L'autre accepte, ou « pas maintenant », sans justification.
2. Rappel : tout ce qui est écrit ici est lu par les deux. C'est la seule exception à l'aperçu avant partage.
3. Chacun écrit depuis son téléphone. L'IA donne la parole à tour de rôle et fait reformuler.
4. Elle propose un accord avec date de bilan, que chacun accepte ou non.
5. Chacun peut arrêter à tout moment, avec un message neutre.

**L'IA n'utilise jamais ici ce qu'elle sait du privé**, et ne laisse pas entendre qu'elle en sait plus. Techniquement, elle ne reçoit que les messages de la séance.

### Signal de pause
Un bouton, le mot convenu, une durée, une heure de reprise obligatoire (24 h maximum).

### Séance avec un·e pro
Avant : 3 points maximum. Après : ce que je retiens, ce qu'on essaie. Export PDF des éléments cochés, avec un nom de fichier neutre.

### En cas de danger
1. Chaque texte passe par un repérage local, même sans IA. L'IA complète si la personne l'a autorisée.
2. Peur, contrôle, violence ou idées suicidaires : la séance s'arrête. Un écran calme nomme la situation, conseille un échange individuel avec un·e pro et affiche :
   - **17** : danger immédiat, police
   - **114** : urgence par SMS, si parler est impossible
   - **3919** : violences faites aux femmes, écoute
   - **3114** : idées suicidaires
3. L'app ne propose plus rien à deux **à cette personne**, jusqu'à ce qu'elle le demande. Rien ne change pour l'autre.
4. Si le signe apparaît pendant une séance à deux, l'IA conclut de façon neutre, sans le commenter. Les ressources ne s'affichent que sur le téléphone de la personne concernée.
5. Aucun historique d'alerte à l'écran. Rappel affiché : un appel ou un SMS laisse une trace dans le téléphone.

Un repérage automatique peut rater des signes : **Aide** reste donc toujours à un geste.

### Discrétion
- **Quitter** : verrouille et ouvre un site neutre. L'app ne peut pas effacer l'historique du navigateur, et le dira.
- **Code** : vérifié par le serveur, qui ne déchiffre rien tant que l'app est verrouillée. Après plusieurs erreurs, il faut le mot de passe.
- **Notifications** : désactivées par défaut. « Vous avez une nouveauté », sans nom ni contenu.

### Mes données
Tout exporter, retirer un accord, quitter l'espace commun, tout supprimer.

## 5. À décider

| # | Question | Ma proposition |
|---|---|---|
| 1 | Chiffrement : par le serveur, ou de bout en bout ? | Par le serveur. De bout en bout, un code oublié ferait tout perdre. |
| 2 | Dictée : micro du clavier, ou bouton dans l'app ? | Micro du clavier au début. Un bouton enverrait la voix à un prestataire de plus. |
| 3 | Fournisseur d'IA ? | Claude, avec une IA simulée pendant le développement. |
| 4 | Nom affiché ? | Un nom neutre : « Choutherapie » se voit sur l'écran d'accueil et dans l'historique. |
| 5 | Usage : vous deux, ou ouverture au public ? | Vous deux d'abord. |

**Avant une ouverture au public :** avis juridique (données sensibles au sens du RGPD, analyse d'impact, hébergement de données de santé, statut éventuel de dispositif médical) et relecture des réponses de l'IA par un·e professionnel·le. La durée de conservation et le lieu de traitement chez le fournisseur d'IA restent à vérifier avant tout texte réel.

## 6. Ordre de construction

1. Base, RLS et tests automatiques
2. Compte, code, sortie rapide, écran Aide
3. Déposer, puis partage
4. IA : repérage du danger d'abord, puis séances seul·e, récap, reformulation
5. Espace commun
6. Séances à deux
7. Séances avec un·e pro, PDF, fil du temps, export et suppression
