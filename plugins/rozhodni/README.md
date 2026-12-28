# Rozhodni

Keď Claude pracuje na väčšej úlohe, potrebuje od teba rozhodnutia. V dlhej odpovedi sa otázky ľahko stratia a odpovedať na ne treba vypisovaním. Plugin Rozhodni ich zbiera do panela vedľa chatu: pri každej otázke vidíš, čo Claude odporúča, odpovieš jedným tlačidlom a všetky odpovede odošleš naraz.

## Inštalácia

**V termináli.** Spusti Claude Code a do poľa na správu napíš:

```text
/plugin install rozhodni --marketplace Zirkman/aiprakticky-plugins
```

1. Claude Code sa opýta, či má pridať marketplace (zdroj, z ktorého sa pluginy inštalujú). Napíš `y`.
2. Potom sa opýta, kde má plugin fungovať. Prvá možnosť znamená vo všetkých tvojich priečinkoch. Potvrď ju klávesom Enter.

**V aplikácii Claude pre počítač, v záložke Code.** Klikni na **+** vedľa poľa na správu, potom **Plugins**, **Add marketplace** a zadaj `Zirkman/aiprakticky-plugins`. Nakoniec klikni na **Add plugin**.

Vyskúšaj ho touto správou:

```text
Chcem si naplánovať víkend. Polož mi tri otázky cez panel Rozhodni.
```

## Ako sa používa

Nič nenastavuješ. Claude panel použije sám, keď od teba potrebuje odpoveď.

1. **Panel sa otvorí vedľa chatu.** V úzkom okne terminálu sa sám neotvorí. Vtedy nad poľom na správu uvidíš riadok „Rozhodni: 2 rozhodnutia čakajú na teba“ s tlačidlom **Otvoriť**. Panel otvoríš aj príkazom `/rozhodni`, alebo okno rozšír.
2. **Vyber odpovede.** Klikni na tlačidlo myšou. Keď v termináli myš nereaguje, napíš `/rozhodni`, po tlačidlách sa pohybuj šípkami a vyber klávesom Enter. Klikanie myšou v termináli zapneš príkazom `/tui fullscreen`. „Podrobnosti“ rozbalia vysvetlenie.
3. **Odošli ich.** Klikni na **Odoslať**, alebo stlač `o`, keď máš kurzor v paneli (do panela ho presunie príkaz `/rozhodni`, späť do správy kláves Esc). Ak máš komentár, napíš ho ako bežnú správu: vybrané odpovede odídu spolu s ňou.

| Situácia | Čo sa stane |
|---|---|
| Otázka už nie je dôležitá | Klikni na **Zruš**. Claude sa k nej nebude vracať. |
| Na niektoré otázky neodpovieš | Ostanú v paneli, odídu len zodpovedané. |
| Claude zmení otázku, na ktorú už máš vybranú odpoveď | Odpoveď sa zmaže a panel ťa požiada o novú. |
| Odpovieš na všetko | Panel sa zavrie a otvorí sa pri ďalšej otázke. |

Tlačidlá a popisy v paneli sú po slovensky. Samotné otázky píše Claude v jazyku, v ktorom mu píšeš ty, teda aj po česky.

## Čo plugin robí na tvojom počítači

- Pridá Claudovi dva nástroje (vložiť otázku, odstrániť otázku) a príkaz `/rozhodni`.
- Keď v paneli čakajú odpovede, pridá ich pred tvoju ďalšiu správu. Keď čakajú nezodpovedané otázky, pripojí k správe pre Clauda ich zoznam. Ten v chate nevidíš.
- Pri novej otázke ti ukáže upozornenie. V termináli cmux na to spustí jeho príkaz `cmux notify`, inde použije upozornenia Claude Code. Zo session na pozadí (`claude --bg`) príde upozornenie, len keď ju máš otvorenú.
- Otázky a odpovede ukladá len do danej konverzácie. Sám nič neposiela na internet a nečíta tvoje súbory.

## Kde funguje

Overené v Claude Code 2.1.358 na Macu, v termináli. Staršia verzia pluginu bola overená aj v aplikácii Claude. Vo Windowse a na Linuxe zatiaľ overené nie je.

Plugin stojí na novej časti Claude Code, ktorá sa ešte môže meniť. Ak po aktualizácii prestane fungovať, napíš nám do [Issues](https://github.com/Zirkman/aiprakticky-plugins/issues).

Pre automatizované behy, pri ktorých nikto nesedí za počítačom, panel vypneš premennou `ROZHODNI_PANE=off` pred príkazom `claude`.

## Odinštalovanie

V termináli v Claude Code napíš:

```text
/plugin uninstall rozhodni@aiprakticky
```

## Pre vývojárov

```bash
claude plugin validate plugins/rozhodni
claude plugin test plugins/rozhodni
```

## Licencia

MIT, pozri [LICENSE](LICENSE). Návrh vychádza z pluginu „decisions“ z [koomai/claude-kit](https://github.com/koomai/claude-kit) (MIT), kód je napísaný nanovo.
