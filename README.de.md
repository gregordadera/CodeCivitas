<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/codecivitas-logo-square-on-dark.png">
    <img src="docs/logo/codecivitas-logo-square-light.png" alt="CodeCivitas" width="320">
  </picture>
</p>

**Erkunde deinen Code als Stadt, gemeinsam mit deinem KI-Agenten.**

> **Version 0.3.0 ist da, mit einer Sicherheitskorrektur für Windows: bitte aktualisieren.** Siehe
> [was neu ist](#neu-in-030) und [Loslegen](#loslegen).

[English](README.md) · Deutsch

https://github.com/user-attachments/assets/0ed725cf-7ea1-43be-bd3d-28f9a3d4b807

---

## Was ist CodeCivitas?

Jeder Code hat eine Gestalt, aber man bekommt sie selten zu sehen. Man öffnet Dateien einzeln, springt zwischen Tabs
und baut sich langsam eine Karte im Kopf. CodeCivitas zeichnet diese Karte für dich.

CodeCivitas macht aus einer Codebasis ein Land voller Städte, durch das du gehen kannst:

- **Projekte werden Städte, Namespaces werden Viertel, Typen werden Gebäude.** Wo etwas steht, zeigt, wohin es gehört.
  Großes sieht groß aus, Kleines klein.
- **Linsen beantworten Fragen.** Statt Ebenen ein- und auszuschalten, stellst du eine Frage, etwa *„Wo ist es
  kompliziert?“*, *„Was wird nicht mehr benutzt?“* oder *„Was ist betroffen, wenn ich das ändere?“*, und die Stadt zeigt
  die Antwort.
- **Dein KI-Agent ist dein Stadtführer.** Er kann dich auf eine Tour mitnehmen, auf die wichtigen Stellen zeigen und
  erklären, wie sie zusammenhängen. Du und der Agent seht dieselbe Stadt zur selben Zeit, und das Steuer behältst du.
- **Fakten kommen aus dem Code, Worte von der KI.** Die Struktur ist gemessen, nicht geraten. Der Agent ergänzt
  Erklärungen, und du kannst beides immer auseinanderhalten.
- **Jeder Weg endet an der echten Codezeile.** Die Stadt ist ein Zugang, kein Ersatz. Ein Klick, und du bist im
  Quelltext.

## Sieh, wohin dein Agent schaut

![Die ganze Stadt in der Dämmerung von oben: ein warmes Licht in der Mitte, von dem Strahlen zu vielen schwach leuchtenden Gebäuden laufen](docs/images/agent-light-cone-dusk.jpg)

Ein KI-Agent liest ständig Code, und meist siehst du nicht, wo. In CodeCivitas hinterlässt er eine Spur: Was er gerade
gelesen hat, leuchtet auf, zusammen mit dem Code, den er wahrscheinlich als Nächstes liest. Du siehst auf einen Blick,
mit welchem Teil des Systems dein Agent arbeitet und welche Teile er noch nicht angefasst hat.

![Ein Flughafen vor der Stadt: ein kleines Flugzeug mit dem Namen des Agenten steht am Terminal](docs/images/agent-arrives-airport.jpg)

Wenn sich ein Agent verbindet, landet sein Flugzeug.

## Genauer hingesehen

![Ein ausgewähltes Gebäude, in Etagen geteilt, neben dem echten C#-Code, eine Methode hervorgehoben, dazu eine Karte mit Fakten zur Klasse](docs/images/city-and-code.jpg)

**Direkt zum Code.** Wähle ein Gebäude und lies den echten Quelltext neben der Stadt. Jede Etage ist ein Member, und
die Karte sagt, was die Klasse ist, wer sie benutzt und was sie benutzt.

![Die Stadt in der Dämmerung von oben mit leuchtenden Bögen zwischen den Projekten](docs/images/system-connections.jpg)

**Das ganze System sehen.** Die wichtigsten Verbindungen zwischen den Projekten auf einen Blick.

![Eine abgedunkelte Stadt, in der einige Gebäude rot leuchten; eine Karte erklärt, warum die gewählte Klasse wahrscheinlich nicht benutzt wird](docs/images/lens-unused.jpg)

**Eine Frage stellen.** *„Was wird nicht mehr benutzt?“* Die Stadt zeigt die Kandidaten, sagt warum und was dagegen
spricht.

![Die Stadt mit einer Tourleiste bei Station 2 von 4, ihrer Erklärung und einem Feld für eine Frage](docs/images/guided-tour.jpg)

**Eine Tour machen.** Dein Agent führt dich Station für Station durch den Code, und du kannst zu jeder nachfragen.

![Abendlicher Blick auf hohe Gebäude mit erleuchteten Fenstern, Bäumen und einem Fluss](docs/images/evening-street.jpg)

**Tag und Nacht.** Nach Einbruch der Dunkelheit zeigen erleuchtete Fenster, auf welche Klassen anderer Code verweist.

<sub>Bilder mit einem erzeugten Beispielsystem.</sub>

## Außerdem in der ersten Vorschau

- **Lernen durch Ausprobieren.** Eine kurze Führung in der Beispielstadt zeigt die Bedienung Schritt für Schritt:
  bewegen, einen Typ finden, eine Frage stellen, den Code lesen. Ein erster Flug über deine Stadt verschafft dir den
  Überblick, mit Untertiteln und auf Wunsch mit Stimme.
- **Den Weg finden.** ein Kompass, eine Mini-Karte und eine flache 2D-Karte für große Systeme. Parks, Plätze und
  einige Wahrzeichen geben Vierteln ein Gesicht, das man sich merkt. Aus der Nähe bekommen Straßen Pflaster,
  Zebrastreifen, Laternen, Bänke und Bäume.
- **Code lesen und ändern, wo er steht.** Der Quelltext öffnet sich neben der Stadt mit C#-Farben. Kleine Änderungen
  gehen direkt dort, und dein eigener Editor (VS Code oder Visual Studio) ist einen Klick entfernt.
- **Den Agenten fragen, was du siehst.** Wähle ein Gebäude, mehrere Gebäude oder die ganze Stadt, und CodeCivitas
  entwirft eine Frage an deinen Agenten. Du liest sie, änderst sie nach Belieben und schickst sie selbst ab.
- **Eigene Touren.** Lass deinen Agenten eine schreiben oder stelle eine aus den Ansichten zusammen, die du besuchst.
  Touren werden neben deiner Solution gespeichert, so kann dein Team sie auch machen.
- **Sehen, was sich geändert hat.** Wenn du zurückkommst, sagt die Stadt, was seit deinem letzten Besuch neu ist, was
  gewachsen ist, was umbenannt wurde und was nicht mehr benutzt wird.
- **Vermerke.** Markiere, was du bewusst behältst, und die Stadt und dein Agent merken es sich.
- **Auf Deutsch und Englisch.**

## Neu in 0.3.0

- **Eine Sicherheitskorrektur für Windows: bitte aktualisieren.** CodeCivitas 0.1.0 bis 0.2.2 startete Git mit
  bloßem Namen, und Windows sucht ein solches Programm zuerst im Ordner der Solution. Eine Datei `git.exe` in diesem
  Ordner, etwa aus einem Download oder einem Repository, dem du nicht traust, lief, sobald die Stadt sich öffnete.
  CodeCivitas startet Git, AICB und den Browser jetzt über ihren vollen Pfad.
- **Prüfe die Dateien, die dein eigenes Werkzeug schreibt.** `npx codecivitas validate App.model.json --strict` sagt, ob
  ein Modell, eine Szene, eine Tour oder ein Vorschlag sein Format einhält, und nennt jeden Fehler mit seiner Stelle in
  der Datei. Das geht in deinen Tests und in der CI, und was der Befehl zusagt, bleibt von Version zu Version gleich. Er
  braucht weder AICB noch das Fenster.
- **Binde deine eigene Sprache an.** Die [Anleitung für Provider](schema/README.md) (Englisch) erklärt das offene
  Modellformat Schritt für Schritt, und ein [kleiner Provider](examples/reference-provider) ohne Abhängigkeiten zeigt,
  wie es geht.
- **Modelle von TypeScript und JavaScript öffnen sich allein.** [EcmaScope](https://github.com/gregordadera/EcmaScope)
  schreibt das Modell eines Projekts in TypeScript oder JavaScript; öffne es mit dem Ordner seines Codes:
  `npx codecivitas shop.model.json --source pfad/zu/shop`. Das Fenster zeigt den Code, das HTML-Template einer
  Angular-Komponente als zweite Datei ihres Typs und die Wörter der Sprache (eine Funktion, ein Typ-Alias). Deine
  Lesezeichen, dein Bebauungsplan und deine Touren kommen ins Repository wie bei einer Solution, und
  `npx codecivitas city export shop.model.json --source pfad/zu/shop` nimmt sie in die geteilte Seite mit.
- **Weniger Gebäude, und der Code tritt hervor.** In einer Stadt aus TypeScript oder JavaScript klappen Interfaces,
  Typ-Aliase und Enums ohne Code in das Gebäude ihrer Datei ein. Die Karte dieses Gebäudes listet sie: Ein Klick wählt
  einen aus und öffnet seinen Code. Die Suche findet sie mit Namen. Unter Einstellungen › Datentypen bekommt jeder
  wieder ein eigenes Gebäude.
- **Ausgehende HTTP-Aufrufe im Modell.** Ein Modell kann jetzt sagen, welche Adressen eine Oberfläche aufruft. So
  lassen sich ein Dienst und seine Oberfläche später Aufruf für Aufruf verbinden. Das Fenster zeichnet diese
  Verbindungen noch nicht.
- **Aufrufe und Benutzungen getrennt.** Über dem Code zeigt der gelesene Member, was er aufruft, getrennt von dem,
  was er nur benutzt, etwa ein Feld: „Ruft 5 auf | Benutzt 21“ statt „Ruft 26 auf“. Listen und Chips nennen einen
  Member mit dem Wort seiner Sprache, etwa function oder constant, wo das Modell eines hat.

Für eine C#-Solution sieht die Stadt aus und funktioniert wie in 0.2.2, nur trennt das Codefenster Aufrufe und
Benutzungen.

## Neu in 0.2.2

- **Auswirkung nennt jede Testklasse.** Mit AICB 0.5.610.1 oder neuer nennt die Linse Auswirkung jede Testklasse, die
  den gewählten Typ erreicht, mit der Zahl ihrer Testmethoden, zum Beispiel „5 Testmethoden von MixerTests“, statt nur
  der ersten paar Tests. Auch die Karte der Linse Tests nennt sie.
- **Die Stadt bleibt, wie sie ist.** Ein Bezirk, der wächst, drängt kein Gebäude mehr zu nah an seinen Nachbarn; beim
  nächsten Start rückt nichts.
- **Deine Ansicht übersteht einen kurzen Verbindungsabbruch**, Liste und Aufgaben-Nadeln folgen jeder neuen Analyse,
  und eine neue Analyse, die du anstößt, während eine läuft, geht nicht mehr verloren. „Wer nutzt das?“ sagt, wenn
  AICB einen umbenannten Namen nicht kennt, statt „niemand“.
- **Mit dem Team teilen aus dem Fenster.** Deine Lesezeichen und dein Bebauungsplan kommen in die Datei im Repository,
  mit der ein Klon öffnet; nach einem `git pull` liest das Fenster geteilte Lesezeichen neu und fragt, bevor es einem
  geänderten Bebauungsplan folgt.

## Neu in 0.2.1

- **Deine eigene Änderung geht vor.** Wechselst du die Linse oder bewegst du die Kamera, während eine Szene deines
  Agenten noch heranfliegt, schaltet ihre später eintreffende Bestätigung nicht mehr zurück, was dein Agent liest. Die
  Teile der Szene, die du nicht angefasst hast, gelten weiter.
- **Auswirkung mit Filter auf die Beziehungsarten** hält die Testklassen, die die Analyse dem gewählten Typ zuordnet,
  von den Typen getrennt, die die gewählten Arten erreichen, und nennt jede zugeordnete Klasse, auch wenn sich mehrere
  eine geerbte Testmethode teilen. Eine gekappte Liste sagt, dass sie nur einen Teil der Tests nennt.
- **Tour-Dokumente nennen die richtige Überladung**, und der Modellvergleich zeigt eine neue wiederhergestellte
  NuGet-Version auch dann, wenn der deklarierte Bereich gleich bleibt.

## Neu in 0.2.0

- **Auswirkung trennt sichere von möglichen Abhängigkeiten.** Bei manchen Beziehungen ist sich die Analyse nicht
  sicher, etwa bei einem Typ, der über Reflection gefunden wird. Bringt eine solche Beziehung einen Typ näher als jeder
  sichere Weg, nennt die Linse Auswirkung jetzt beides, zum Beispiel: „Direkte Nutzung möglich (über eine unsichere
  Beziehung). Eine Abhängigkeit ist in 2 Schritten belegt (über B).“ Karte, Liste, Legende und das, was dein Agent
  liest, sagen dasselbe, und wer die unsicheren ausblendet, behält diese Typen.
- **Typen in Testprojekten heißen so.** Auswirkung zählt sie als „9 Typen in Testprojekten“, statt sie Tests zu
  nennen. Wo die Analyse dem gewählten Typ Testmethoden zuordnet, werden deren Klassen eigens genannt; ein älteres
  Modell sagt, dass es das nicht weiß.
- **Der Stadt-Export lässt mehr weg.** `npx codecivitas city export` lässt jetzt auch die in `<ai>`-Tags beschriebene
  Verantwortung und den Kontext weg, wie die übrigen Kommentare; Rolle, Schicht und Domäne bleiben. Der Export eines
  Solution-Filters (`.slnf`) klappt und trägt den Namen des Filters.
- **Korrekturen.** Der Kopf der Codeansicht nennt die Zeile, die du geöffnet hast, nicht eine Zeile weiter unten in
  einer kurzen Datei, und der Link nach VS Code ebenso. Bei mehreren offenen Fenstern übernimmt ein Fenster die Führung
  erst nach einer Aktion von dir darin, und die Szenen des Agenten springen nicht mehr zurück, wenn eine ältere
  Bestätigung spät ankommt.

## Neu in 0.1.2

- **Aus dem Editor in die Stadt.** `npx codecivitas show src/Shop/Cart.cs:42` fliegt die offene Stadt zum Gebäude
  dieser Datei und Zeile. Leg es in VS Code, Visual Studio oder Rider auf eine Taste (siehe
  [CLI-README](packages/cli/README.md)), und die Stadt folgt dem Code, den du gerade liest.
- **Neue Gebäude wachsen sehen.** Der Reiter Chronik und die Suche bieten „Neue Gebäude wachsen lassen“: Die Gebäude,
  die seit deinem letzten Besuch oder seit der vorigen Analyse neu sind, sinken in den Boden und wachsen noch einmal,
  die anderen bleiben stehen. In der 3D-Stadt siehst du sie auch aus der Ferne wachsen, und ihre Gerüste, Schilder und
  Namen wachsen mit. Mit reduzierter Bewegung leuchten sie stattdessen auf.
- **Touren mit Bildern und als PDF.** `npx codecivitas tours markdown --output docs/onboarding.md --pictures` fügt zu
  jeder Station ein Bild der Stadt hinzu, und `npx codecivitas tours pdf` schreibt eine Tour als PDF zum Weitergeben.
  Beides nutzt Chrome oder Edge auf deinem Rechner.
- **Korrektur: keine Pfade in Tour-Dokumenten.** Eine Tour, die mit `--output` außerhalb des Repositorys der Solution
  geschrieben wurde, verlinkte ihre Dateien über einen Weg hinauf bis zum Laufwerk und schrieb so die Ordner deines
  Rechners ins Dokument. Links gibt es jetzt nur noch innerhalb des Repositorys; anderswo stehen die Dateien ohne Link.

## Neu in 0.1.1

- **Landschaften.** Das Land zwischen den Städten gibt es in drei Bildern: Wald und Wiese (Vorgabe), Winter und Süden.
  Beim ersten Öffnen einer Solution wirst du einmal gefragt, und unter Einstellungen → Landschaft änderst du es
  jederzeit. Jede Landschaft bedeutet dasselbe: ein Gürtel aus Bäumen um jede Stadt, Wasser um jeden Ordner der
  Solution, Berge an ihrer Grenze, die Küste mit dem Hafen für fremden Code. Die Stadt selbst und ihr Plan bleiben
  genau, wie sie sind.
- **Ansichten mit dem Team teilen.** `npx codecivitas bookmarks export` legt deine Lesezeichen in
  `.codecivitas/bookmarks.json` neben die Solution. Committe die Datei, und wer die Solution öffnet, findet sie unter
  „Im Repository geteilt“.
- **Die Stadt mit Leuten teilen, die CodeCivitas nicht haben.** `npx codecivitas city export` schreibt deine Stadt als
  eine HTML-Datei, die jeder Browser öffnet, auch direkt von der Platte. Sie enthält die Namen aus dem Code, nie den
  Quelltext oder seine Kommentare.
- **Touren und Diagramme für eure Doku.** `npx codecivitas tours markdown` schreibt eine Tour als Markdown-Dokument
  für ein Wiki oder einen Pull Request, und „Als Diagramm kopieren“ legt die Auswahl, einen Weg oder die Projekte als
  Mermaid-Diagramm in die Zwischenablage.
- **Der Bebauungsplan aus dem Repository.** Der Baumodus sagt, ob der Plan der Viertel aus dem Repository kommt. Hast
  du ihn geändert, kannst du den Plan des Repositorys wieder übernehmen; deiner wird aufgehoben, und ein Klick holt
  ihn zurück.
- **Korrekturen.** Was dein Agent über die Auswahl liest, ist kürzer und auf den Punkt, Touren eines Modells ohne
  Member-Daten nennen Member nicht mehr veraltet, und Änderungen, die du machst, während eine neue Analyse lädt,
  gehen nicht mehr verloren.

## Für wen ist es?

Die erste Vorschau ist für Entwicklerinnen und Entwickler gemacht, die sich **in Code einarbeiten, den sie noch nicht
kennen**: ein neuer Job, ein neues Team, ein geerbtes Projekt, ein Open-Source-Projekt, zu dem du beitragen willst.

Es hilft auch bei der täglichen Arbeit an vertrautem Code, und Architektinnen und Tech Leads können nach
Schwachstellen suchen: Für die Architektur, die Brennpunkte und den Zustand des Codes gibt es je eine Linse. Spätere
Versionen sollen für sie mehr tun und auch allen helfen, die lernen wollen, wie echte Software aufgebaut ist.

## Woher kommen die Fakten?

CodeCivitas rät nicht, wie dein Code zusammenhängt. Ein Analysewerkzeug, das den Code so liest wie der Compiler,
zeigt ihm, was wirklich da ist.

Heute gibt es zwei solche Werkzeuge: **[AICB](https://github.com/gregordadera/aicb-roslyn-mcp)** (AIContextBuilder), das **C# / .NET**-Solutions
liest, und **[EcmaScope](https://github.com/gregordadera/EcmaScope)**, das Projekte in **TypeScript und JavaScript**
liest. Eine Beispielstadt, die sonst nichts braucht, ist bei CodeCivitas dabei, sodass du dich sofort umsehen kannst.

Weitere Analysewerkzeuge sind in Arbeit. Jedes ist ein eigener lokaler MCP-Server und schreibt dasselbe offene
Modell, damit die Stadt mehr Sprachen zeigen kann:

| Werkzeug | Sprachen | Quelltext | Stand |
|---|---|---|---|
| [AICB for C#](https://github.com/gregordadera/aicb-roslyn-mcp) | C# / .NET | geschlossen | verfügbar |
| [EcmaScope](https://github.com/gregordadera/EcmaScope) | TypeScript, JavaScript | offen (Apache-2.0) | verfügbar |
| [SerpentScope](https://github.com/gregordadera/SerpentScope) | Python | offen (Apache-2.0) | in Arbeit |
| [AICB for Java and Kotlin](https://github.com/gregordadera/aicb-jvm-mcp) | Java, Kotlin | geschlossen | in Arbeit |
| [AICB for C and C++](https://github.com/gregordadera/aicb-cpp-mcp) | C, C++ | geschlossen | in Arbeit |
| [GobanScope](https://github.com/gregordadera/GobanScope) | Go | offen (Apache-2.0) | in Arbeit |
| [ElephantScope](https://github.com/gregordadera/ElephantScope) | PHP | offen (Apache-2.0) | in Arbeit |
| [HermitScope](https://github.com/gregordadera/HermitScope) | Rust | offen (Apache-2.0) | in Arbeit |

Der Stadt selbst ist egal, welche Sprache sie zeigt. **Du bist eingeladen, CodeCivitas zu forken** und ein
Analysewerkzeug für jede andere Sprache anzuschließen. Wir würden es gern sehen. Das
Modell, das sie liest, ist ein offenes Format, ebenso Touren und Szenen: siehe
[Formate und Schnittstellen](docs/formats.md) (auf Englisch).

## Am Beispiel ausprobieren

Neben der Beispielstadt liegt in diesem Repository eine kleine C#-Solution zum Ausprobieren:
[`examples/ColorMixer.SelectionLab`](examples/ColorMixer.SelectionLab). Sie ist bereit zum Öffnen: AICB ist für Codex,
Claude Code und OpenCode eingerichtet, die Stadt ist geplant (Schichten, Fachbereiche und die Gebäude jedes Viertels),
und eine kurze Führung erklärt den Code. Ihre [README](examples/ColorMixer.SelectionLab/README.md) (auf Englisch) sagt,
was du brauchst und wie du sie öffnest.

## Welche Agenten?

CodeCivitas arbeitet mit KI-Coding-Agenten, nicht nur mit denen eines Anbieters. Dein Agent verbindet sich über das
[Model Context Protocol (MCP)](https://modelcontextprotocol.io) mit der Stadt. Ausprobiert haben wir es mit **Codex**,
**Claude Code** und **OpenCode**; andere Agenten, die MCP sprechen, sollten auch gehen. Zum Umsehen brauchst du
keinen Agenten: Stadt, Linsen und Code funktionieren auch allein.

## Was ist Version 0.1?

Eine erste Vorschau. Sie ist zum Ausprobieren, Hinterfragen und Verbessern da. Rechne mit Ecken und Kanten und damit,
dass sich noch vieles ändert. Deine Rückmeldung bestimmt, wie es weitergeht.

Was du brauchst:

- [Node.js](https://nodejs.org) 24 oder neuer.
- Einen aktuellen Browser. Eine Grafikkarte hilft; ohne sie zeigt CodeCivitas eine flache Karte statt der 3D-Stadt.
- Für deinen eigenen Code: eine C# / .NET-Solution und das Analysewerkzeug AICB oder ein Projekt in TypeScript oder
  JavaScript und das Analysewerkzeug EcmaScope. Für die Beispielstadt: nichts weiter.

## Loslegen

**Erst einmal umsehen.** Die Beispielstadt braucht sonst nichts:

    npx codecivitas --sample

**Die eigene C# / .NET-Solution öffnen.** Einmal das Analysewerkzeug [AICB](https://github.com/gregordadera/aicb-roslyn-mcp) installieren, dann CodeCivitas im Ordner
deiner Solution starten:

    dotnet tool install -g aicb-roslyn-mcp
    npx codecivitas

**Das eigene Projekt in TypeScript oder JavaScript öffnen.** Einmal das Analysewerkzeug
[EcmaScope](https://github.com/gregordadera/EcmaScope) installieren, es das Modell deines Projekts schreiben lassen und
das Modell dann mit dem Ordner seines Codes öffnen:

    npm install -g ecmascope
    ecmascope export pfad/zu/shop --out shop.model.json
    npx codecivitas shop.model.json --source pfad/zu/shop

`ecmascope export` nimmt einen Ordner, eine `package.json` oder eine `tsconfig.json`. Starte das installierte
`ecmascope`, nicht `npx ecmascope` im Ordner des Projekts: Dort folgt npm der `.npmrc` des Projekts. Exportiere neu,
wenn sich der Code geändert hat.

**Den Agenten anbinden.** CodeCivitas spricht das Model Context Protocol (MCP):

| Agent | Einrichten mit |
|---|---|
| Claude Code | `claude mcp add codecivitas -- npx -y codecivitas mcp` |
| Codex | `codex mcp add codecivitas -- npx -y codecivitas mcp` |
| OpenCode | in `opencode.json`: `"mcp": { "codecivitas": { "type": "local", "command": ["npx", "-y", "codecivitas", "mcp"] } }` |

Unter Windows `cmd /c` vor `npx` setzen. `npx codecivitas --help` zeigt die Zeilen für dein System. Die
[Paketseite](https://www.npmjs.com/package/codecivitas) (auf Englisch) erklärt die Optionen, die Rezepte für den
Agenten und wie dein Agent AICB mitbenutzt. Wenn etwas nicht klappt: [Fehlerhilfe](docs/troubleshooting.md) (auf
Englisch).

## Kostenlos, und das bleibt so

CodeCivitas ist kostenlos und quelloffen unter der [Apache License 2.0](LICENSE). Es gibt keine bezahlten Funktionen,
und es sind keine geplant.

## Rückmeldungen, Issues und Beiträge

- **Beobachte** dieses Repository (Watch), um von neuen Versionen zu erfahren.
- **Etwas funktioniert nicht?** Sieh zuerst in der [Fehlerhilfe](docs/troubleshooting.md) nach (auf Englisch).
- **Ein Problem gefunden oder eine Idee?** Öffne ein [Issue](../../issues/new/choose). Die Formulare fragen nach dem,
  was wir brauchen, um zu helfen. Bitte lies vorher, [wie wir mit Issues und Beiträgen umgehen](CONTRIBUTING.md)
  (auf Englisch). Du darfst gern auf Deutsch schreiben.
- **Fragen und Vorzeigen, was du gebaut hast,** gehören in die [Discussions](../../discussions).
- **Sicherheitsprobleme** meldest du vertraulich, nie in einem öffentlichen Issue: siehe [SECURITY.md](SECURITY.md).
- Für alle, die mitmachen, gilt unser [Verhaltenskodex](CODE_OF_CONDUCT.md).

CodeCivitas wird von einer einzelnen Person betreut. Jede Meldung wird gelesen, aber eine Antwort kann ein paar Tage
dauern.
