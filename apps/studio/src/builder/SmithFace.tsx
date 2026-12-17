// Smith's poses beside the chat box. The hammering sprite plays while he works.
import angry from "../brand/smith/smith-angry.webp";
import confused from "../brand/smith/smith-confused.webp";
import excited from "../brand/smith/smith-excited.webp";
import happy from "../brand/smith/smith-happy.webp";
import impatient from "../brand/smith/smith-impatient.webp";
import pointing from "../brand/smith/smith-pointing.webp";
import proud from "../brand/smith/smith-proud.webp";
import sad from "../brand/smith/smith-sad.webp";
import speaking from "../brand/smith/smith-speaking.webp";
import waiting from "../brand/smith/smith-waiting.webp";
import working from "../brand/smith/smith-working.webp";

const FACES = { angry, confused, excited, happy, impatient, pointing, proud, sad, waiting };
export type Mood = keyof typeof FACES | "working";

/** Smith at 48 px: the hammering frames as a sprite (styles.css .smith-working), or one face. */
export function SmithFace({ mood, explaining = false }: { mood: Mood; explaining?: boolean }) {
  return (
    <span
      data-mood={mood}
      aria-hidden="true"
      className="smith-face grid size-12 shrink-0 place-items-center"
    >
      {mood === "working" ? (
        <span className="smith-working" style={{ backgroundImage: `url(${working})` }} />
      ) : (
        <img
          src={mood === "happy" && explaining ? speaking : FACES[mood]}
          alt=""
          width={48}
          height={48}
          className="size-12"
        />
      )}
    </span>
  );
}
