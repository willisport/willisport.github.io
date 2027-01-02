# Trainingsregeln des Planers (Stand 24.12.2026)

Der Planer (`sync/planner.py`, `sync/planner_allrounder.py`) richtet sich nach diesen Regeln. Jede Regel hat eine Begründung aus der Studienlage und steht als automatischer Test in `sync/test_allrounder.py`. Wo die Studienlage dünn ist, steht das dabei – es gibt keinen „perfekten“ Plan, nur einen begründeten.

## 0. Hybrid-Plan: wie die Woche zusammengesetzt wird (seit 24.12.2026)

Gilt für alle Wochen ab `hybridFrom` (30.11.2026). Die Inhalte der Kraft-, Core- und Mobility-Einheiten sind Willis Sache und bleiben, wie sie sind. Hier steht nur, **wann** was liegt. Tests: `StrategyRules`, `SecondLongRun`, `BlockedDaysNextToKeyRuns`, `SeminarDays`, `WeekTexts` und `ReturnAfterLongIllness` in `sync/test_allrounder.py`. Wo eine Regel in diesem Abschnitt einer älteren weiter unten widerspricht, gilt dieser Abschnitt.

| Regel | Begründung | Im Planer |
|---|---|---|
| **Kein Beintag am Tag vor dem langen Lauf oder den Intervallen** (schwere Beine und Bein-Ausdauer) und **nie zwei Beintage direkt hintereinander**, auch nicht über den Wochenwechsel (Sonntag → Montag). Für die schweren Beine ist der Tag vor dem langen Lauf oder den Intervallen fest gesperrt: Ist kein anderer Tag frei, fallen sie aus, und die Woche sagt das. Passt es bei der Bein-Ausdauer nicht anders, fällt sie aus. | Nach Krafttraining für die Beine sind Laufökonomie und Laufleistung 24–48 h schlechter ([Doma 2017, Übersicht](https://pubmed.ncbi.nlm.nih.gov/28702901/), [Doma & Deakin 2013](https://pubmed.ncbi.nlm.nih.gov/23724883/)). | feste Sperre in der Tagessuche, `legs_pen_h`, `endu_pen`, `endu_fb_ok` |
| **Am selben Tag erst der Lauf, die Kraft mindestens 4 Stunden später.** Der Lauf liegt dann früh am Morgen. | Je länger die Pause zwischen Ausdauer und Kraft, desto weniger stören sie sich: 6 h gelten als Minimum, 24 h sind am besten ([Robineau 2016](https://pubmed.ncbi.nlm.nih.gov/25546450/)). Der Planer legt beides möglichst auf verschiedene Tage; am selben Tag ist der Lauf immer locker und liegt mindestens 4 h davor (mehr lässt ein Arbeitstag oft nicht zu). | `early_run_ok` |
| **Nach einem großen langen Lauf** (ab 21 km oder Simulation) am nächsten Tag keine Beine, keine Intervalle, keine harten Ergo-Blöcke, keine Sprünge, keine Zusatz-Geräte, kein Seil-Aufwärmen; das Rad dann nicht nüchtern. Das ist eine feste Sperre, auch am Montag nach einem großen Lauf am Sonntag. Am Tag des großen Laufs selbst gibt es auch kein Seil-Aufwärmen. | Muskelschäden und leere Speicher nach langen Läufen brauchen etwa 48 h. | `after_big`, `long_big` |
| **Nie drei belastende Tage hintereinander** (langer Lauf, Intervalle, Ergo-Blöcke, beide Beintage), auch über den Wochenwechsel: Waren Samstag und Sonntag belastet, gibt es am Montag keine Beine, keine Intervalle und keine harten Ergo-Blöcke. Einzige Ausnahme: der lange Lauf selbst, wenn er sonst ganz ausfiele. | Ermüdung nach Krafttraining hält Tage an, nach Ausdauer meist unter 24 h; leichte Tage dazwischen halten die wichtigen Einheiten gut ([Doma 2017](https://pubmed.ncbi.nlm.nih.gov/28702901/)). | `row_pen`, `tail_full`, Übergabe `loadTail` |
| **Zweiter langer Lauf** (`b2bKm`, Laufen mit müden Beinen): immer am Tag **nach** dem langen Lauf, und er zählt als belasteter Tag. Also: am Tag danach kein Beintag, keine Intervalle, keine harten Ergo-Blöcke. Er liegt nie neben den Intervallen, nie am Tag nach den schweren Beinen und nie am Tag der schweren Beine; am Tag der Bein-Ausdauer nur früh am Morgen mit mindestens 4 Stunden Abstand und nur, wenn der lange Lauf kein großer war. Nach einem großen langen Lauf (ab 21 km) plus zweitem Lauf: kein dritter Lauftag direkt davor oder danach (lieber ein lockerer Lauf weniger), am Tag danach keine Sprünge, keine Zusatz-Geräte, kein Seil, Rad nicht nüchtern. Passt er nicht in die Woche, fällt er aus, und die Woche nennt das („zweiter langer Lauf“). | Zwei lange Läufe hintereinander sind Trainerpraxis für Ultra-Läufe, keine Vergleichsstudie. Die Erholung danach folgt denselben Gründen wie nach einem großen langen Lauf. | `b2b_pick`, `b2b_early`, `after_big`, Übergaben `loadTail` und `b2bBig` |
| **Eine harte Ausdauer-Einheit pro Woche:** Intervall-Lauf und Ergo-Blöcke wechseln sich ab; in den Wochen ohne harte Einheit „Ergo-Blöcke (leicht)“. In Wochen mit Intervall-Lauf gibt es das leichte Ergo nur, wenn ein Tag dafür frei ist (nicht am Tag vor oder nach den Intervallen, nicht vor dem langen Lauf, nicht am Beintag) – meist also nicht. In Wochen mit langem Lauf ab 22 km gar keine harte Einheit. Das leichte Ergo liegt nie am Tag des zweiten langen Laufs; in Wochen mit zweitem langen Lauf nur an einem lauffreien Tag, sonst fällt es aus. Der Text am leichten Ergo nennt den wahren Grund (ruhige Woche, erster Einstieg nach Krankheit, Tag nach dem langen Lauf oder Woche ohne harte Einheit). | Etwa 80 % der Einheiten locker, 20 % hart; mehr harte Intervalle bringen langfristig keinen überzeugenden Zusatznutzen ([Seiler 2010](https://europepmc.org/article/MED/20861519)). | `hardPlan`, sonst Wechsel nach Kalenderwoche |
| **Sprünge nur mit frischen Beinen:** immer zuerst, nie am Bein-Ausdauer-Tag, nie am Tag des langen Laufs, nie am Tag nach einem Beintag. | Nach harten Sprüngen ist die Sprungleistung bis zu 72 h schlechter ([Chatzinikolaou 2010](https://pubmed.ncbi.nlm.nih.gov/20386477/)); „Sprünge vor dem schweren Heben“ ist Trainerpraxis, keine Vergleichsstudie. | `put_plyo`, `banned_` |
| **Langer Lauf steigt um höchstens etwa 10 %** gegenüber dem längsten Lauf der letzten 30 Tage (bei kurzen Läufen um höchstens 1 km); jede vierte Woche ist leichter. Ausnahme: die Backyard-Simulation (Runden mit Pausen, ganz locker) darf deutlich darüber liegen – zum Beispiel 5 Runden = 33,5 km nach 22 km am Stück. Jede Zeile der Wochen-Tabelle sagt selbst, ob sie eine leichte Woche ist (`deload` wahr/falsch). | Mehr als 10 % über dem längsten Lauf der letzten 30 Tage: deutlich mehr Verletzungen ([Frandsen 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12421110)). | Wochen-Tabelle `runOverrides` |
| **Schlaf geht vor:** nach einem späten Dienst beginnt das Training frühestens 9,5 h nach der Heimkehr. | Unter 6 h Schlaf erkältet man sich etwa doppelt so oft ([Prather 2015](https://pubmed.ncbi.nlm.nih.gov/26118561/)). | `sleepAfterLateMin` (570), `late_return_min` |
| **Zusatz-Geräte nur, wo sie nicht stören:** nichts am Tag des langen Laufs, der Intervalle oder der Bein-Ausdauer, nichts an Schon-Tagen, nichts an einem ganzen Seminartag, nichts im Studio direkt nach dem Dienst, wenn kurz nach der Heimkehr schon die nächste Einheit beginnt, höchstens fünf Karten am Tag. Stairmaster nur an leichten Tagen, Rückwärtsgehen auch nach den schweren Beinen. Das ergibt bis zu zwei Mal pro Woche und Gerät, in vollen Wochen weniger. | Stairmaster ist zusätzliche Beinarbeit, Rückwärtsgehen eine leichte Knie-Übung. | Block „Mini-Einheiten“ |
| **Core dreimal pro Woche** (`coreSessions: 3`), nie an zwei Tagen hintereinander, auch nicht über den Wochenwechsel – dann lieber ein Core weniger. Dasselbe gilt für Schulter/Arme. | Willis Wunsch; Rumpf und Schultern brauchen einen Tag Pause. | `core_third`, `core_mon_off`, Übergaben `Core` und `Arms` |
| **Ganzer Seminartag** (mit Fahrt ab zehn Stunden außer Haus): Langer Lauf, Intervalle, Ergo-Blöcke und beide Beintage liegen lieber an einem anderen Tag. Das ist eine weiche Regel: Gibt es in der Woche keinen besseren Tag, bleibt die Einheit am Abend stehen. | Nach einem langen Tag mit viel Sitzen und Zuhören ist eine große Einheit am Abend wenig wert. Eigene Abwägung, keine Studie. | `sem_day` |
| **Rund um einen Wettkampf:** In der Wettkampfwoche und in den Erholungswochen danach ist das Seil-Aufwärmen klein (2×60). In der ersten Woche nach dem Wettkampf fährt das Rad nicht nüchtern. Nach einem Wettkampf am Vorabend steht „Ausschlafen nach dem Wettkampf“ am Tag. | Erst erholen, dann wieder aufbauen. | `raced1_`, Seil-Stufen |
| **Weiterer Wettkampf** (`extraRaces`, z. B. eine Generalprobe vor dem Hauptwettkampf): Der Tag zeigt eine eigene Karte. Mit fester Rundenzahl steht der Stopp dabei: Nach der letzten Runde ist Schluss, auch wenn es gut läuft. Der Tag danach ist Ruhetag mit 30 min lockerer Bewegung. Am Tag davor steht nur lockeres Auslaufen (außer an einem Ruhetag, einem kranken Tag, einem Tag ohne Lauf oder in den ersten Tagen nach einer Krankheit). Rundherum gilt von selbst: nichts Hartes ab Montag der Wettkampfwoche und ab drei Tagen davor bis neun Tage danach · kein Beintag an den zwei Tagen davor und den neun Tagen danach · in der Wettkampfwoche kein schwerer Beintag, auch kein ausdrücklich gewünschter · an den Tagen 2 bis 4 danach kein Lauf · in den neun Tagen danach kein Rad auf nüchternen Magen · höchstens sieben Trainingstage am Stück bis zum Wettkampf (sonst kommt vorher ein freier Tag). Ohne eigenen Wochenplan hat die Wettkampfwoche höchstens drei kurze lockere Läufe. Den Umfang der Wochen danach legt der Wochenplan fest. Ein krank gemeldeter Tag geht vor. Im Wiedereinstieg nach einer Krankheit und bei Beschwerden mit Laufverbot bleibt die Karte stehen, beginnt aber mit der Bedingung: nur starten, wenn gesund und schmerzfrei – sonst absagen. Ein Eintrag am Tag des Ziels oder Zwischenziels oder direkt daneben wird übersprungen, ebenso ein kaputter Eintrag. | Der Wettkampf ist der lange Lauf der Woche. Nach einem Berg-Ultra über 166 km war die Muskelkraft bei der Messung nach 16 Tagen wieder beim Ausgangswert, der größte Teil der Erholung lag in den ersten neun Tagen (Millet et al. 2011, PLoS ONE). Ein kürzerer, flacher Lauf belastet weniger – die neun Tage sind bewusst vorsichtig gewählt (eigene Abwägung). Die feste Rundenzahl schützt den Aufbau für den Hauptwettkampf. | `extra_races`, `extra_race_item` |
| **Die Überschrift der Woche sagt nur, was stimmt:** „letzter langer Lauf“ steht drei Wochen vor dem Wettkampf nur dann, wenn wirklich ein langer Lauf ab 20 km geplant ist und kein Wiedereinstieg läuft. | Klare Ansage statt falscher Erwartung. | `week_label` |

### Wiedereinstieg nach langer Krankheit (ab 8 Tagen)

Die Stufen zählen ab dem ersten gesunden Tag und wandern mit dem Tag der Gesundmeldung. Grundlage: gestufte Rückkehr nach Atemwegsinfekten ([IOC 2022](https://pubmed.ncbi.nlm.nih.gov/35863871/), [Elliott 2020](https://pubmed.ncbi.nlm.nih.gov/32571796/)). Stopp-Zeichen: Brustschmerz, Herzstolpern, ungewohnte Luftnot, Schwindel, neues Fieber.

| Tage | Was |
|---|---|
| 1–2 | nur locker aufs Rad, 30 min |
| 3–4 | kurze lockere Läufe |
| 5–7 | dazu Oberkörper und Core |
| 8–14 | schwere Beine leicht (1 Satz weniger), nichts Hartes, noch keine Bein-Ausdauer |
| 15–21 | Bein-Ausdauer leicht, langer Lauf kurz, Ergo nur leicht und nie am Lauftag (bis Tag 14 gar kein Ergo) |
| ab 22 | Sprünge (auch die kleinen Sprungübungen nach dem Lauf), harte Ergo-Blöcke – in der vierten Woche mit einem Block weniger –, Zusatz-Geräte |
| ab 29 | Intervall-Läufe |

Dazu: 14 Tage nichts nüchtern, 21 Tage kein Lauf am Bein- oder Ergo-Tag. In den ersten 14 Tagen höchstens drei Lauftage pro Woche und nie zwei hintereinander, in der dritten Woche möglichst nicht hintereinander. Reihenfolge beim Laufen: erst die Dauer, dann die Häufigkeit (Woche 1 und 2 drei Lauftage, ab Woche 3 vier), die Härte zuletzt.

Auch die kleinen Dinge fangen wieder klein an: Seil-Aufwärmen frühestens ab Tag 8 und dann wieder mit 3×40, danach Woche für Woche mehr. Die Sprünge beginnen ab Tag 22 wieder bei der ersten Stufe (erst nur Seil), egal wie weit der Kalender schon wäre. Schwere Beine, Bein-Ausdauer und Schulter/Arme laufen bis Tag 28 als „Leichter Einstieg“ mit einem Satz weniger.

Die Lauflängen sind in den ersten vier Wochen gedeckelt, egal was die Wochen-Tabelle sagt (wichtig, wenn die Gesundmeldung später kommt als gedacht): Tag 3–7 höchstens 3 km, Tag 8–14 höchstens 4 km; in der Woche mit Tag 15–21 ist kein Lauf länger als 5 km, in der Woche mit Tag 22–28 keiner länger als 6 km. Das gilt für den langen Lauf und für die lockeren Läufe. Ausnahme: ausdrücklich abgesprochene Längen (`runKmDay` für einen Tag, `longKmWeek` für den langen Lauf einer Woche) gehen vor – höchstens 1 km mehr als der bisher längste Lauf seit dem Wiedereinstieg und nur, wenn Puls und Sehnen nach dem letzten Lauf unauffällig waren (Abwägung, keine Studienwerte).

Danach folgen vier Brücken-Wochen zurück zur Wochen-Tabelle: In Woche 5, 6, 7 und 8 nach der Gesundmeldung gelten höchstens 50 %, 60 %, 75 % und 90 % der Tabellen-Werte. Damit es nach Woche 4 nicht wieder kürzer wird, gibt es Untergrenzen: langer Lauf 7, 8, 9, 10 km und lockere Läufe 5, 5, 6, 7 km – aber nie mehr, als die Tabelle selbst vorsieht. Ab Woche 9 gilt die Tabelle wieder ganz.

In den ersten acht Wochen gibt es keinen zweiten langen Lauf und keine Backyard-Simulation. Was deshalb fehlt, nennt die Woche als „im Wiedereinstieg noch nicht eingeplant: …“ (nicht „keine Zeit für: …“).

Die Tabelle nennt die frühesten Zeitpunkte. Die Wochen-Tabelle darf vorsichtiger sein und Hartes später bringen. Reihenfolge dann: leichtes Ergo → hartes Ergo → Intervall-Lauf.

## 1. Kraft und Ausdauer zusammen

| Regel | Begründung | Im Planer |
|---|---|---|
| Kraft und Ausdauer an **getrennten Tagen**, sonst **mindestens 6 Stunden Abstand**; am selben Tag zuerst Kraft | Interferenzeffekt: v. a. Schnellkraft und Beinkraft leiden, wenn beides direkt hintereinander kommt ([Meta-Analyse zur Reihenfolge](https://pmc.ncbi.nlm.nih.gov/articles/PMC5752732/), [Übersicht 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11359207/)). Die 6 Stunden sind eine Faustregel, kein gemessener Grenzwert. | Beintraining nie am Tag einer harten Einheit oder des langen Laufs; Läufe und Beine möglichst an verschiedenen Tagen |
| **Push 2×, Pull 2×, Beine 1×** pro Woche | Bei gleichem Gesamtvolumen sind 2× und 3× pro Muskelgruppe etwa gleich wirksam ([Schoenfeld 2019](https://mennohenselmans.com/training-frequency-2018-meta-analysis-review/), [Schoenfeld 2016](https://pubmed.ncbi.nlm.nih.gov/27102172/)). Die Beine bekommen durch das Laufen zusätzlich Reize. | `want = Push 2, Pull 2, Legs 1` |
| **3 freie Tage** zwischen gleichen Einheiten (Push Di → Sa) | Willis Regel für volle Erholung; liegt auf der sicheren Seite. Die Studien verlangen es nicht streng. | `MIN_GAP = 4`, gilt auch über den Wochenwechsel |
| Push und Pull **wechseln sich ab** | Gleichmäßige Belastung des Oberkörpers, keine zwei gleichen Einheiten hintereinander | Kostenfunktion in der Planung |
| Schwere Beine (Kniebeuge, Kreuzheben) bleiben im Plan, **schwer statt nur viele Wiederholungen** | Schweres Krafttraining und Sprungtraining verbessern die Laufökonomie um etwa 2–8 % ([Blagrove 2018](https://repository.lboro.ac.uk/articles/journal_contribution/Effects_of_strength_training_on_the_physiological_determinants_of_middle-_and_long-distance_running_performance_a_systematic_review/9619553), [Update 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11052887)). | Übungsbibliothek: Kniebeuge/Kreuzheben, keine einbeinigen Übungen (Willi mag sie nicht) |

## 2. Laufen und Rad

| Regel | Begründung | Im Planer |
|---|---|---|
| Etwa **80 % locker, 20 % hart** (polarisiert) | Beste Datenlage für Ausdauersportler ([Seiler](https://pmc.ncbi.nlm.nih.gov/articles/PMC4621419/)); die Zahlen sind eine Beschreibung von Spitzenathleten, kein Gesetz. | 1× VO2max, 1× Schwelle (Rad), 1× langer Lauf pro Woche, alles andere Zone 2 |
| **Laufen und Rad abwechselnd**, keine Laufserien an Folgetagen | Sehnen und Gelenke passen sich langsamer an als das Herz-Kreislauf-System ([Runner's Connect](https://runnersconnect.net/return-to-running/)); der Wechsel hält den Ausdauerreiz bei weniger Stoßbelastung. | Kombinationssuche, auch über den Wochenwechsel |
| Harte Einheiten nie hintereinander, Beine nicht direkt vor/nach einer harten Einheit | Erholung zwischen harten Reizen | Planer + Tests |
| **Kein starres 10-%-Gesetz.** Wichtiger: ein einzelner Lauf nicht mehr als etwa 10 % länger als der längste Lauf der letzten 30 Tage | Das 10-%-Wochenlimit ist schlecht belegt ([Marathon Handbook](https://marathonhandbook.com/the-10-rule-new-study-suggests-weve-been-doing-it-wrong-this-whole-time/), [Outside](https://www.outsideonline.com/health/running/training-advice/running-101/myth-of-the-10-percent-rule/)); ein Kohortenbericht (BJSM) sah mehr Verletzungen bei Einzelläufen, die deutlich länger waren als der längste der letzten 30 Tage. Nur Beobachtungsdaten. | Einzelläufe bleiben kurz (Backyard: 6 km pro Runde) statt eines einzigen langen Laufs; Wochenumfang nach Krankheit steigt schneller als bei Neulingen, weil Willi vorher 49 km pro Woche lief |

## 3. Wiedereinstieg nach Krankheit

| Regel | Begründung | Im Planer |
|---|---|---|
| Erst wieder trainieren, wenn **fieberfrei und Symptome nur oberhalb des Halses**; bei Fieber, Husten, Atemnot sofort stoppen | Übliche sportmedizinische Empfehlung ([Tabelle in PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC7176256/table/Tab4)) | Hinweise im Coach |
| Die ersten Tage **locker**, harte Einheiten **frühestens nach etwa einer Woche** | Coaching-Empfehlungen ([Runner's Connect](https://runnersconnect.net/how-to-return-to-running-after-the-flu-or-a-fever/)) | `returnRamp`, `hardFrom` (bei Willi: harte Einheiten ab 9.11.) |
| Rückkehr zum alten Umfang etwa **in so vielen Tagen, wie man ausgefallen ist**; Herz-Kreislauf kehrt schneller zurück als Sehnen | Mehrere Coaching-Quellen, uneinheitlich (zwei bis sechs Wochen). Keine harte Studienlage. | Umfang steigt von 12 → 20 → 34 km (Willi 49 km vor der Krankheit) |

## 4. Tapering vor einem Wettkampf

| Regel | Begründung | Im Planer |
|---|---|---|
| **Umfang um etwa 40–60 % senken, Intensität und Häufigkeit beibehalten**, ein bis drei Wochen | Meta-Analysen: [Wang 2023](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10171681/), [Bosquet 2007](https://coachsci.sdsu.edu/csa/vol131/bosquet.htm) | Rennwoche: Faktor 0,6, noch ein kurzer Reiz (Schwelle) früh in der Woche, **keine harten Einheiten in den letzten 3 Tagen** |
| Danach ein ruhiger Tag + eine ruhige Woche | Erholung | Regeneration am Tag danach, Erholungswoche |

## 5. Backyard-Lauf (jede volle Stunde 6 km)

| Regel | Begründung | Im Planer |
|---|---|---|
| **Rennspezifisch** üben: mehrere Runden mit Pause | Ein einziger langer Lauf trainiert etwas anderes als wiederholte 6-km-Runden mit Pausen ([inov8-Plan](https://www.inov8.com/blog/post/backyard-ultra-training-plan)) | „Backyard-Simulation“: 3 Runden in der Vorvorwoche, 2 Runden eine Woche davor |
| **Langsamer starten, als es sich gut anfühlt**, keine Zeit „sparen“ | Häufigster Anfängerfehler ([Tailwind](https://tailwindnutrition.com/blogs/tw/what-is-a-backyard-ultra-and-how-do-you-fuel-for-one)) | Renntag-Text |
| In der Pause **sofort essen**, etwa 30–60 g Kohlenhydrate pro Stunde, 300–600 ml trinken nach Durst, Koffein später, nur Bekanntes essen | Verpflegungsempfehlungen der Hersteller und Läuferportale ([Multiday Running](https://multidayrunning.com/nutrition/backyard-ultra-nutrition)); Werte schwanken, **im Training testen** | Renntag-Text, Simulation: „essen/trinken wie am Renntag“ |

## 6. Mini-Einheiten (5–15 Minuten, optional)

Kleine Zusatzreize statt zusätzlicher voller Einheiten. Sie sind begrenzt (maximal ca. 90 Minuten pro Woche), immer optional und in den Einstellungen abschaltbar (`miniSessions`).

| Einheit | Wann | Belegt? |
|---|---|---|
| **Wandsitzen** 2× 45 s (alle 2 Wochen länger, bis 75 s; ist die Stufe zu lang, hält `wallSitSec` eine feste Dauer) + **2× 15 langsame Wadenheben** (später 20) | direkt nach **jedem** Lauf (an jedem Lauftag, nicht an Radtagen) | Isometrische Übungen lindern kurzfristig Knieschmerzen (kleine Studien zum Patellarsehnenschmerz, [BJSM 2015](https://bjsm.bmj.com/content/49/19/1277.abstract)); für die Laufökonomie sind isometrische Übungen laut Meta-Analyse eher weniger wirksam; Wadenheben mit langsamem Absenken stärkt die Achillessehne (Übersichtsarbeit, überwiegend Beobachtung/Reha). Dass es die Laufökonomie verbessert, ist nicht belegt. |
| **Sprungübungen** 5 min (2×15 Pogo-Sprünge = kleine federnde Hüpfer auf den Fußballen mit kurzem Bodenkontakt, 2×20 m Skippings = lockeres „Kniehebelauf“) | 2×/Woche nach einem lockeren Lauf, erst wenn harte Einheiten erlaubt sind; nicht in der Rennwoche | Meta-Analyse 2024 ([Sports Medicine](https://pmc.ncbi.nlm.nih.gov/articles/PMC11052887)): Plyometrie verbessert die Laufökonomie vor allem bei **niedrigen Tempi (bis ca. 12 km/h)**, über alle Tempi hinweg nicht signifikant; schweres Krafttraining wirkt eher auch bei höherem Tempo. Passt zu deinen lockeren Läufen. Strides allein: nur Trainerwissen, keine Studie. |
| **Rückwärtsgehen am Berg** 10 min (Laufband: Woche 1–2 6 % bei 3 km/h, dann alle 2 Wochen steiler/schneller bis 12 % bei 4 km/h; Handlauf nur leicht berühren) | bis zu 2×/Woche hinter der Kraft oder direkt nach der Frühschicht im Studio (im Hybrid-Plan nur an passenden Tagen, siehe Abschnitt 0) | Belegt vor allem bei Kniearthrose ([Meta-Analyse zu Rückwärtsgehen bei Kniearthrose](https://journals.sagepub.com/doi/abs/10.1177/0269215518801430)); für Läufer/Laufleistung nicht belegt – hier eine knieschonende Zusatzbelastung. |
| **Stairmaster** 15 min, Puls ca. 125–140 (du kannst noch sprechen) | bis zu 2×/Woche hinter der Kraft oder nach der Frühschicht, nicht in der Rennwoche (im Hybrid-Plan nur an passenden Tagen, siehe Abschnitt 0) | Gelenkschonendes Ausdauer-Cross-Training; verbessert Laufzeit/VO2 etwas weniger als Laufen selbst (eine ältere Studie, nur Sekundärquelle). |

Die Zahlen für Steigung, Geschwindigkeit und Dauer sind Trainerpraxis mit sicherer Steigerung, keine Studienwerte (bei Rückwärtsgehen gibt es keine Studie zur Steigung).

Nicht belegt, deshalb nicht im Plan: Strides als eigener Baustein, Hüft-Clamshells, Seitwärtsgehen mit Miniband (Monster Walk) als Extra. Der mittlere Gesäßmuskel ist schon über Abduktoren-Maschine, seitliches Beinheben, Seitstütz und Copenhagen Plank abgedeckt. Vorbeugend bei gesunden Läufern sind die Studien uneinheitlich. Bei vorderem Knieschmerz empfiehlt die Leitlinie Hüft- plus Kniekräftigung (JOSPT 2019), dann kommt das Band-Seitwärtsgehen als Reha-Baustein in den Plan.

## Grenzen

- Viele Quellen sind Läuferportale oder Hersteller. Die Meta-Analysen sind belastbarer, sagen aber oft nur „Richtung“, keine exakten Zahlen.
- Der Planer kennt keine Tagesform. Garmin-HRV, Schlaf und Ruhepuls fließen nur in die Coach-Einschätzung ein, nicht in die Wochenplanung.
- Bei Beschwerden (Knie, Waden, Fuß) im Coach-Tab eintragen, dann nimmt der Plan Läufe und schwere Einheiten heraus.
