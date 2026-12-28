import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlayerAvatar } from "../src/components/PlayerAvatar";

describe("PlayerAvatar", () => {
  it("renders player face image when photo_code is available", () => {
    render(
      <PlayerAvatar
        player={{
          web_name: "Saka",
          position: "MID",
          team_short_name: "ARS",
          photo_code: 223340,
          team_code: 3,
        }}
      />
    );
    const img = screen.getByRole("img", { name: "Saka" });
    expect(img).toHaveAttribute(
      "src",
      "https://resources.premierleague.com/premierleague25/photos/players/110x140/223340.png"
    );
  });

  it("falls back to a blank black avatar when face image fails to load", () => {
    render(
      <PlayerAvatar
        player={{
          web_name: "Raya",
          position: "GKP",
          team_short_name: "ARS",
          photo_code: 154561,
          team_code: 3,
        }}
      />
    );
    const faceImg = screen.getByRole("img", { name: "Raya" });
    fireEvent.error(faceImg);

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Raya blank avatar")).toBeInTheDocument();
  });

  it("renders a blank black avatar immediately when photo_code is missing", () => {
    render(
      <PlayerAvatar
        player={{
          web_name: "Unknown",
          position: "DEF",
          team_short_name: "ARS",
          photo_code: null,
          team_code: 3,
        }}
      />
    );
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Unknown blank avatar")).toBeInTheDocument();
  });
});
