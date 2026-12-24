# 🎡 Lungvikshjulet

Ett frågesportspel för sällskap. Tv:n (en dator kopplad till tv:n) är värdskärm och visar hjulet, frågorna och ställningen. Spelarna går med och svarar med sina mobiler.

## Så går ett spel till

1. Öppna **`/vard`** på datorn som är kopplad till tv:n. Ett nytt spel skapas med en fyrbokstavskod och en QR-kod.
2. Spelarna skannar QR-koden (eller går till **`/spela`**), skriver koden och sitt namn.
3. **Omröstning:** varje spelare väljer upp till fem kategorier och en svårighetsgrad (lätt, medel, svår eller varierande). De fem kategorierna med flest röster är med i spelet. Lika röster lottas.
4. **Tio omgångar:** värden snurrar hjulet, som slumpar fram en av de fem kategorierna. Frågan visas på tv:n och alla svarar på mobilen bland fyra alternativ. Rätt svar ger 500–1000 poäng, mer ju snabbare man svarar.
5. Efter varje fråga visas rätt svar och vem som leder i 20 sekunder. Sedan snurrar hjulet av sig självt för nästa omgång (värden kan också gå vidare direkt).
6. Efter tionde omgången utses vinnaren med fanfar och fyrverkerier.

Värden styr med knapparna på skärmen eller med **mellanslag**.

## Spellägen

- **Frågesport** (`/vard`): blandade kategorier, se nedan.
- **Musikquiz** (`/vard?lage=musik`): bara musikfrågor där en låt spelas och man svarar på vem artisten är, vad låten heter, vilka andra låtar artisten har gjort eller vilket land artisten kommer från. Kategorierna är Pop, Hårdrock, 70-tal, 80-tal, 90-tal, 2000-tal, Nya superhits (2010 och framåt) och Gamla superhits (före 2010). Samma låt kommer aldrig två gånger i ett spel, även om den finns i flera kategorier.

Läget kan också bytas i lobbyn innan omröstningen.

## Låtlinjen

Ett eget musikspel (`/latlinjen`) där var och en bygger en tidslinje av låtar i årtalsordning. Tv:n är spelbordet, mobilerna används för att placera och utmana. Spelarna går med via **`/spela`** med koden som vanligt och skickas vidare till Låtlinjens mobilsida.

1. Alla får ett startkort (låt + årtal) och 2 poletter 🪙.
2. På din tur spelas en okänd låt på tv:n via Spotify. Du trycker på mobilen där låten passar i din tidslinje: före, mellan eller efter dina kort. Lika årtal räknas som rätt på båda sidor.
3. Skriv gärna artist och låttitel. Båda rätt ger en polett (stavfel, accenter och "The" förlåts). Värden kan godkänna en gissning som datorn inte förstod.
4. Sedan kan de andra **utmana** i 15 sekunder: välj en annan ledig plats i din tidslinje för en polett. Har du fel och en utmanare rätt, tar utmanaren kortet till sin egen tidslinje.
5. **Våga eller vinn:** placerar du rätt väljer du på mobilen om du vill **våga en låt till** eller **stanna och spara** korten. Placerar du fel ryker alla kort du lagt under omgången (markerade med 🎲), men tidigare sparade kort behåller du. Väljer du inget inom 30 sekunder sparas korten automatiskt. Värdskärmen har också knappar för båda valen.
6. Poletter (max 5): 1 för att byta låt, 3 för att köpa ett kort som läggs in automatiskt.
7. Först till 10 kort vinner (5–15 kan väljas i lobbyn). Når du målet mitt i en omgång sparas korten direkt. Fanfar och fyrverkerier.

I lobbyn väljer värden vilka låtlistor som ska ingå (samma låtar som i musikfrågorna, utan dubbletter). Värdskärmen har knappar för att spela låten igen, byta låt om den inte går att spela och hoppa över en spelare som inte är vid mobilen.

Låtlinjen behöver Spotify på värdskärmen. Inloggningen fungerar som i frågesporten och man kommer tillbaka till Låtlinjen efteråt. Låtarna spelas från början, högst 45 sekunder per lyssning ("Spela låten igen" ger 45 nya sekunder). En nedräkning syns på tv:n.

## Röda tråden

Ett musikquiz med teman (`/rodatraden`). Varje tema har tio låtar, och varje låt hänger ihop med temat genom titeln, texten eller artistens namn. Är temat djur och låten Eye of the Tiger är svaret *tiger*. Spelarna går med via **`/spela`** som vanligt.

1. Värden väljer ett av 50 teman på tv:n, eller slumpar. Teman som redan spelats är gråa.
2. Låtarna spelas via Spotify. Alla skriver kopplingen på mobilen. Facit visas när alla svarat eller tiden (30–90 s) tagit slut.
3. Rätt koppling ger 1 poäng. Med **svår regel** (väljs i lobbyn) ger rätt låttitel och rätt artist 1 poäng var.
4. Datorn rättar förlåtande: stavfel, ändelser (tigern, hästar) och svenska eller engelska ord. Värden kan klicka på ett svar på tv:n för att godkänna eller underkänna det.
5. Efter tio låtar visas ställningen. Välj ett nytt tema, eller avsluta och kora vinnaren med fanfar och fyrverkerier.

Spela i lag genom att använda en mobil per lag och skriva lagnamnet i stället för sitt namn.

Temana ligger i [`questions/teman.json`](questions/teman.json):

```json
{ "id": "djur", "name": "Djur", "emoji": "🐾", "songs": [
  { "song": "Eye of the Tiger", "artist": "Survivor", "answer": "tiger", "accept": ["tigrar", "tigers"], "clue": "titel" }
] }
```

- `answer` visas som facit. `accept` är fler svar som räknas som rätt.
- `clue` är `titel`, `artist` eller `text` och visas som förklaring. `why` (valfritt) är en egen förklaring, t.ex. för ordlekar.
- Varje tema måste ha exakt tio låtar. Servern kontrollerar filen när den startar. `spotifyId` kan låsa en viss version av låten.

## Kategorier

Musik, Historia, Vetenskap, Nöje, Aktuella nyheter, Företagslogotyper, Kända personer och Sport.

Frågorna ligger som JSON i [`questions/`](questions/), en fil per kategori. Musikquizets kategorier heter `musik-pop.json`, `musik-hardrock.json`, `musik-70.json` och så vidare.

```json
{ "id": "hist-0001", "difficulty": "latt", "question": "…", "options": ["Rätt", "Fel", "Fel", "Fel"], "answer": 0 }
```

- Logotypfrågor har `logo` (ett namn från [Simple Icons](https://simpleicons.org), t.ex. `"apple"`) i stället för `question`. Logotypen visas som bild på tv:n. Välj logotyper där företagsnamnet inte syns i bilden.
- Kända personer har `person` (artikelns titel på engelska Wikipedia, t.ex. `"Greta_Thunberg"`) i stället för `question`. Tv:n visar artikelns huvudbild och frågar "Vem är det här?". Servern hämtar bilderna från Wikipedia när den startar och hoppar över personer som saknar bild. Se vilka som saknas på `/api/bilder`.
- `difficulty` är `latt`, `medel` eller `svar`.
- `answer` är index (0–3) för rätt alternativ. Alternativen blandas när frågan visas.
- Musikfrågor har i stället `song`, `artist`, `year` och `spotifyId`. Medan låten spelas frågar spelet slumpvis vem artisten är, vad låten heter, vilken annan låt artisten har gjort, vilken av fyra låtar artisten inte har gjort, eller vilket land artisten kommer från. Det frågar aldrig om årtal (`year` används av Låtlinjen och för att välja felaktiga alternativ från ungefär samma tid). De felaktiga alternativen hämtas från andra låtar i samma kategori. Landsfrågan ställs bara för artister som finns i `questions/artistland.json` (huvudartist med små bokstäver → land); artister där landet går att diskutera är utelämnade med flit.

I årtiondeskategorierna (70-tal, 80-tal osv.) ligger alla fyra svarsalternativ inom årtiondet, och låtens år måste ligga där. Frågor som redan visats kommer inte igen när man trycker **Spela igen**.

Servern kontrollerar alla frågor när den startar och vägrar starta om något är fel.

## Musik via Spotify

Musikfrågorna spelar låten på värdskärmen via Spotify. Det kräver ett **Spotify Premium**-konto och en egen Spotify-app:

1. Skapa en app på [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard). Kryssa i **Web API** och **Web Playback SDK**.
2. Lägg till Redirect URI: din adress följt av `/vard`, till exempel `https://lungvikshjulet.onrender.com/vard`. Spotify godtar bara `https`, eller `http://127.0.0.1:3000/vard` när du kör lokalt.
3. Sätt miljövariabeln `SPOTIFY_CLIENT_ID` till appens Client ID. Ingen Client Secret behövs.
4. Klicka **Logga in med Spotify** i lobbyn på värdskärmen.

Låtarna söks fram automatiskt utifrån titel och artist. Vill du låsa en viss version, fyll i `spotifyId` i `questions/musik.json`. Låttiteln är dold tills rätt svar visas. Utan Spotify visas låten som text i stället.

## Köra lokalt

```bash
npm install
npm start        # http://localhost:3000
npm test
```

För att testa snabbare: `ROUNDS=3 QUESTION_SECONDS=8 REVEAL_SECONDS=5 npm start`.

Mobilerna måste nå datorn, så använd datorns IP-adress (t.ex. `http://192.168.1.20:3000`) om du testar hemma i samma wifi.

## Driftsättning på Render

Repot har en `render.yaml`. I Render: **New → Blueprint**, välj repot och fyll i `SPOTIFY_CLIENT_ID` när Render frågar. Eller skapa en **Web Service** med byggkommando `npm ci` och startkommando `npm start`.

Bra att veta:
- Spelen lever i serverns minne. Startas tjänsten om försvinner pågående spel.
- På Renders gratisnivå somnar tjänsten efter en stunds inaktivitet. Öppna sajten en minut innan ni ska spela så hinner den vakna.

## Status

- [x] Grundspelet: lobby, omröstning, hjul, frågor, poäng, final
- [x] Musik via Spotify (värden loggar in med Spotify Premium)
- [ ] Frågebank med cirka 500 frågor per kategori
- [ ] Driftsättning på Render

## Karaoke

Sjung till YouTube på tv:n (`/karaoke`). Mobilen är mikrofon och ger poäng på sången. Spelarna går med via **`/spela`** som vanligt.

1. Öppna `/karaoke` på datorn som är kopplad till tv:n och ljudanläggningen.
2. Spelarna lägger till låtar från mobilen: klistra in en länk från YouTube-appen (**Dela → Kopiera länk**), eller sök om sökning är påslagen (se nedan). Välj gärna en karaokeversion med text. Andra kan trycka **Sjung med** för duett (upp till fyra sångare).
3. Värden startar nästa låt. Sångarna trycker på 🎤 i mobilen och tillåter mikrofonen. När alla är redo räknar tv:n ner och videon startar.
4. Under låten visar tv:n varje sångares poäng, ton och en tonkurva live. Publiken kan skicka 👏 🔥 ❤️ som flyger över skärmen.
5. När videon är slut (eller tiden gått, välj 60/90/120 s eller hela låten) visas poängen 0–1000 med betyg och delbetyg. Topplistan visar kvällens bästa insatser.
6. Avsluta när ni vill: kvällens karaokestjärna (bästa enskilda insats) koras med fanfar och fyrverkerier.

**Så räknas poängen.** Mobilen kan inte höra vilka toner låten har, så den bedömer sången i sig: *tonsäkerhet* (hur nära varje hållen ton ligger en riktig halvton), *tonart* (om tonerna håller sig i en dur- eller mollskala), *stabilitet* (inget fladder på tonerna), *närvaro* (hur stor del av låten du sjunger) och *energi* (hur tydligt rösten hörs över musiken). Analysen sker helt i mobilens webbläsare (`public/karaoke-score.js`), inget ljud skickas någonstans.

**Rösten i högtalarna.** Sångarens mikrofon spelas i tv-datorns ljudutgång, alltså anläggningen. Mobilen försöker först skicka ljudet direkt till tv-datorn (WebRTC, kortast fördröjning, kräver i praktiken samma wifi). Kommer den uppkopplingen inte igång inom fem sekunder skickas rösten i stället via servern, vilket alltid fungerar men ger lite längre fördröjning. Tv:n visar för varje sångare om rösten går *direkt via wifi* eller *via servern*, med en nivåmätare. Slå av och på med *🔊 Röst i högtalarna*. Volymreglaget går upp till 500 %, eftersom mobilmikrofoner (särskilt iPhone) ger svag signal, och en kompressor hindrar att ljudet spricker. Volymen sparas i webbläsaren. Om webbläsaren stoppar ljudet visas en röd knapp: klicka på den. Räkna med en fördröjning på ungefär 0,1–0,3 sekunder direkt och lite mer via servern, så det låter lite som eko och passar som förstärkning. Står någon nära högtalarna kan det börja tjuta (rundgång): sänk volymen, håll mobilen nära munnen och bort från högtalarna, eller stäng av rösten.

**Fördröjning.** Tv:n visar uppmätt fördröjning per sångare, till exempel *Direkt via wifi · ≈ 40 ms + ljudutgång 30 ms*. Den första siffran är vägen från mobilen. Den andra är datorns egen ljudutgång, som kan bli stor med HDMI till tv eller soundbar och mycket stor med Bluetooth (150–250 ms). 🐢 *Via servern* är alltid långsammare eftersom ljudet går fram och tillbaka till Render. Lägsta fördröjning får man med mobil och dator på samma wifi och datorns ljud via kabel (3,5 mm, USB-ljudkort eller optisk) till förstärkaren. Vill man ha helt fördröjningsfri röst kopplar man en riktig mikrofon till förstärkaren eller mixern och stänger av *Röst i högtalarna*. Mobilen räknar poäng ändå.

**Mikrofon vid datorn (USB).** Under *Mikrofon* på tv-sidan väljer man *📱 Mobilen* (som förut) eller *🎙️ Datorns mikrofon*. Med datorns mikrofon väljer man enhet i listan (till exempel en USB-mikrofon eller mottagaren till en trådlös mikrofon), och nivåmätaren visar att den tar emot ljud. Tv-sidan räknar då poängen för den som står på tur, mobilen visar bara *Ta mikrofonen vid tv:n*. Är *Röst i högtalarna* på spelas mikrofonen direkt i webbläsarens ljudutgång, utan någon väg via wifi eller server. Valet av enhet sparas i webbläsaren. Byt läge mellan låtarna, inte mitt i en.

**Windows "Lyssna på den här enheten".** Ett alternativ är att låta Windows själv spela upp mikrofonen, vilket ofta ger något kortare fördröjning än webbläsaren:

1. Högerklicka på högtalarikonen → *Ljudinställningar* → *Fler ljudinställningar* (eller kör `mmsys.cpl`).
2. Fliken *Inspelning* → välj USB-mikrofonen → *Egenskaper*.
3. Fliken *Lyssna* → kryssa i *Lyssna på den här enheten* → välj samma uppspelningsenhet som tv:n/soundbaren → *OK*.

Använd **antingen** Windows-lyssningen **eller** *Röst i högtalarna* i spelet, aldrig båda, annars hörs rösten dubbelt med en liten förskjutning. Med Windows-lyssningen: stäng av *Röst i högtalarna* (poängen räknas ändå). Volymen styrs då under fliken *Nivåer* i samma fönster. Fördröjningen genom HDMI till tv eller soundbar finns kvar i båda fallen; den slipper man bara med en mikrofon som går direkt in i en förstärkare eller mixer.

Valfritt: med en egen TURN-server (miljövariablerna `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL`) går direktvägen även mellan olika nät.

**Tips.** Håll mobilen nära munnen som en mikrofon och låt skärmen vara på. Mikrofon kräver https, vilket Render har. Vissa YouTube-videor får inte spelas på andra sajter; då säger tv:n till och man väljer en annan version.

**Låtlistan.** Knappen *📖 Välj ur låtlistan* på tv:n (och *Bläddra i låtlistan* i mobilen) visar ett 160-tal karaokeklassiker i kategorier: svenska klassiker, schlager och Melodifestivalen, 70-, 80-, 90- och 2000-tal, 2010-tal och nyare, rock, duetter samt film och musikal. På tv:n väljer man först vem som sjunger. När en låt väljs första gången letar servern upp en karaokeversion som får spelas på andra sajter och kommer ihåg den. Låtlistan ligger i [`questions/karaoke.json`](questions/karaoke.json). En låt kan få ett fast `videoId` om man vill välja exakt vilken video som spelas:

```json
{ "id": "europe-the-final-countdown", "song": "The Final Countdown", "artist": "Europe", "cat": "80", "videoId": "xxxxxxxxxxx" }
```

**Videor som inte får spelas.** Sökningen visar bara videor som YouTube säger får bäddas in och spelas i Sverige. Om tv:n ändå nekas en video hoppar spelet automatiskt till nästa låt i kön, visar ett meddelande till sångaren och döljer videon i kommande sökningar.

**Sökning (valfritt).** Lägg in miljövariabeln `YOUTUBE_API_KEY` i Render (en gratis nyckel för YouTube Data API v3 från Google Cloud Console). Då kan man söka på låtar direkt i mobilen, och sökningen letar automatiskt efter karaokeversioner. Gratiskvoten räcker till ungefär 100 sökningar per dag. Låtlistan använder samma sökning första gången en låt väljs, och kräver alltså nyckeln. Utan nyckel fungerar inklistrade länkar.
