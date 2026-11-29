# 🎡 Lungvikshjulet

Ett frågesportspel för sällskap. Tv:n (en dator kopplad till tv:n) är värdskärm och visar hjulet, frågorna och ställningen. Spelarna går med och svarar med sina mobiler.

## Så går ett spel till

1. Öppna **`/vard`** på datorn som är kopplad till tv:n. Ett nytt spel skapas med en fyrbokstavskod och en QR-kod.
2. Spelarna skannar QR-koden (eller går till **`/spela`**), skriver koden och sitt namn.
3. **Omröstning:** varje spelare väljer upp till fyra kategorier och en svårighetsgrad (lätt, medel, svår eller varierande). De fyra kategorierna med flest röster är med i spelet. Lika röster lottas.
4. **Tio omgångar:** värden snurrar hjulet, som slumpar fram en av de fyra kategorierna. Frågan visas på tv:n och alla svarar på mobilen bland fyra alternativ. Rätt svar ger 500–1000 poäng, mer ju snabbare man svarar.
5. Efter varje fråga visas rätt svar och vem som leder.
6. Efter tionde omgången utses vinnaren med fanfar och fyrverkerier.

Värden styr med knapparna på skärmen eller med **mellanslag**.

## Kategorier

Musik, Historia, Vetenskap, Nöje, Aktuella nyheter, Företagslogotyper, Kända personer och Sport.

Frågorna ligger som JSON i [`questions/`](questions/), en fil per kategori:

```json
{ "id": "hist-0001", "difficulty": "latt", "question": "…", "options": ["Rätt", "Fel", "Fel", "Fel"], "answer": 0 }
```

- `difficulty` är `latt`, `medel` eller `svar`.
- `answer` är index (0–3) för rätt alternativ. Alternativen blandas när frågan visas.
- Musikfrågor har i stället `song`, `artist`, `year` och `spotifyId`. Spelet räknar själv fram fyra årtal; ju svårare fråga, desto närmare varandra ligger de.

Servern kontrollerar alla frågor när den startar och vägrar starta om något är fel.

## Köra lokalt

```bash
npm install
npm start        # http://localhost:3000
npm test
```

För att testa snabbare: `ROUNDS=3 QUESTION_SECONDS=8 npm start`.

Mobilerna måste nå datorn, så använd datorns IP-adress (t.ex. `http://192.168.1.20:3000`) om du testar hemma i samma wifi.

## Driftsättning på Render

Repot har en `render.yaml`. I Render: **New → Blueprint**, välj repot, klart. Eller skapa en **Web Service** med byggkommando `npm ci` och startkommando `npm start`.

Bra att veta:
- Spelen lever i serverns minne. Startas tjänsten om försvinner pågående spel.
- På Renders gratisnivå somnar tjänsten efter en stunds inaktivitet. Öppna sajten en minut innan ni ska spela så hinner den vakna.

## Status

- [x] Grundspelet: lobby, omröstning, hjul, frågor, poäng, final
- [ ] Musik via Spotify (värden loggar in med Spotify Premium)
- [ ] Frågebank med cirka 500 frågor per kategori
- [ ] Driftsättning på Render
