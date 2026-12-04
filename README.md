# Hornet Flight — F/A-18C (Meta Quest, WebXR)

Simulateur de **vol** du F/A-18C dans le navigateur du Quest : cockpit 3D, modèle de vol façon VTOL VR, terrain avec reliefs, piste, atterrissage et **ravitaillement en vol** (perche + panier). Aucun bouton de cockpit : tu ne touches qu'à **la vitesse (gaz)** et à **la direction (manche)**, avec les deux manettes.

## Commandes (Quest)
| Main | Geste | Effet |
|---|---|---|
| **Droite** | maintenir gâchette *ou* grip, puis **incliner la manette** comme un joystick | manche : avant/arrière = tangage, gauche/droite = roulis |
| Droite | joystick (sans rien maintenir) | manche de secours |
| **Gauche** | **joystick haut / bas** | **gaz** (progressif ; arrêt au cran MIL, relâcher puis repousser pour la post-combustion) |
| Gauche | clic du joystick | **auto-gaz** : garde la vitesse ; le joystick change alors la vitesse affichée (ATC sur le HUD) |
| Gauche | gâchette maintenue | aérofrein |
| A / B / X | boutons | départ : en vol / derrière le ravitailleur / sur la piste |
| Y | bouton | recentrer le siège |

Train, volets, perche et freins de roues sont **automatiques**. Clavier (PC) : flèches = manche, W / S = gaz, Espace = aérofrein, T = auto-gaz, V = vue extérieure, 1 / 2 / 3 = départ, souris = regarder.

## Vol
- Commandes de vol électriques façon Hornet : le manche commande la **charge (g)** et la **vitesse de roulis**, avec une réponse douce au centre (expo) et une montée progressive (g et roulis lissés). Manche au neutre = trajectoire conservée.
- Sensibilité réglable : `?sens=1.3` (plus sensible) ou `?sens=0.8` (plus doux).
- Décollage : gaz à fond, tirer le manche vers 135 kt. Atterrissage : ~150 kt, PAPI à gauche de la piste, freins automatiques gaz au ralenti.
- Ravitaillement : orbite à 15 000 ft. Une **étiquette au-dessus du ravitailleur** et le HUD donnent sa **vitesse en kt** ; sous ta vitesse, le HUD affiche l'écart (+/- kt). Astuce : clic sur le joystick gauche pour l'auto-gaz, puis cale la vitesse sur celle du ravitailleur. La perche sort seule à moins de 2,5 km ; feux du pod rouge / ambre (prêt) / vert (transfert).

## Avion et décor
- Avion complet autour du cockpit : nez, verrière (arceau, rétroviseurs), LEX, ailes avec becs, volets et ailerons animés, dérives et gouvernes de direction, stabilisateurs monoblocs, aérofrein dorsal, perche, AIM-9 en bout d'aile, réservoirs, siège éjectable, manche et manette des gaz qui bougent.
- Écrans allumés : moteur et carburant (gauche), HSI avec piste et ravitailleur (droite), carte mobile (central).
- Décor : relief, champs en parcelles avec haies, forêts avec arbres 3D près du sol, villages, roches, neige, mer avec reflets et écume, brume, piste avec marques de pneus et balisage, ravitailleur détaillé.

## Fichiers
`index.html` + `fly_*.js` : `fly_physics.js` (modèle de vol), `fly_input.js` (commandes), `fly_terrain.js` (terrain), `fly_decor.js` (arbres, villages), `fly_world.js` (ciel, piste, ravitailleur), `fly_aircraft.js` (avion, cockpit, écrans), `fly_hud.js`, `fly_audio.js`, `fly_main.js`. Réutilise `cockpit.glb`, `cockpit_meta.json`, `throttle.js` et `BufferGeometryUtils.js` du dépôt.
Paramètres d'URL : `?lite` (terrain plus léger), `?scale=0.8` (résolution VR), `?fov=1` (foveation), `?spawn=tanker`, `?sens=1.2`.

## Ancien module d'entraînement
Le module d'entraînement cold start / systèmes d'origine reste disponible dans `trainer.html`.

---

# Hornet VR Trainer — F/A-18C (Meta Quest 3, WebXR)

Simulateur d'entraînement **cockpit complet** du F/A-18C, calé sur le comportement du **module DCS**, à lancer dans le navigateur du Quest 3 (ou d'un PC).

- Cockpit **1:1 F/A-18C Lot 20** issu du modèle de référence **OpenHornet**, avec les vraies plaques de légende, éclairage des panneaux (CONSOLES / INST PNL), mode nuit, verrière animée, combiner HUD.
- **Cold start en mode examen** : APU, ENG CRANK, allumage, ralenti, EGT, IFEI, alarmes, INS (8 min / STD HDG), FCS RESET / BIT, débrief détaillé.
- **Scénarios** (jet en route, systèmes prêts) : hot start au sol, air-air (CAP), air-sol (strike), navigation.
- **HUD collimaté** (NAV, A/A, A/G : ACM, TD box, DLZ, SHOOT, AIM-9, canon, CCIP / AUTO, JDAM, Maverick, HARM, laser).
- **Radar APG-73** : RWS / TWS / STT / ACM (BST, VACQ, WACQ, GACQ), L&S / DT2, LTWS, barres, azimut, PRF, portée, A/G MAP / GMT / SEA.
- **Armement** : AIM-9X, AIM-7M, AIM-120C, canon, Mk-82, GBU-12, GBU-38, AGM-65F, AGM-88C, page STORES, Master Arm / SIM, LOCK / SHOOT.
- **Capteurs** : pod Litening (vidéo IR, WIDE / NARO / ZOOM, ATRK / PTRK, laser TRIG, LST), autodirecteur Maverick (vidéo).
- **Guerre électronique** : ALR-67 (page EW, tonalités, voyants AI / SAM / CW / AAA), menaces qui tirent, leurres.
- **Radios** : COMM 1 / 2, AWACS DARKSTAR (bogey dope, picture), Link 16 sur la page SA.
- **HOTAS virtuel** sur les manettes Quest + **HOTAS clavier** sur PC.
- **Sons du cockpit** synthétisés (moteurs, APU, ECS, hydraulique, verrière, clics, tonalités AIM-9 / RWR, canon, voix d'alerte).

## Utilisation
Ouvrir la page GitHub Pages du dépôt dans le navigateur du Quest 3, puis **Entrer en VR**. Le détail des commandes est dans le panneau « Commandes » de la page.

- Manettes : viser + gâchette = vers l'avant / le haut / sens horaire, grip = inverse, B / Y = recentrer, A / X = panneau.
- HOTAS virtuel : appui **long** sur le clic du stick d'une manette (droite = manche, gauche = manette des gaz).
- Mains : appuyer du doigt, pincer + tourner le poignet pour les molettes.

## Construction
`.github/workflows/build.yml` récupère les données OpenHornet, convertit le STEP en glTF, plaque les légendes,
puis publie `app/` sur GitHub Pages. Rien de binaire n'est stocké dans le dépôt.

Aucun élément d'Eagle Dynamics (modèles, textures, sons) n'est utilisé : tout est reconstruit (géométrie OpenHornet, sons synthétisés).

Licence : CC BY-NC-SA 4.0 (voir `LICENSE.md`).
