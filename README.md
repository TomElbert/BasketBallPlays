# Coach Tom's CourtLab

A static basketball play designer. No build step or server-side code is required.

## Run locally

From this folder, run `python -m http.server 8000` and open `http://localhost:8000/`. Serving over HTTP is needed to fetch the example playbook; opening `index.html` directly may block those requests. Your saved library stays in the browser's local storage for that origin.

## Design a play

- In the play designer, position players on the whiteboard, choose a drawing tool in the toolkit on the right, and use **Play sequence** on the left to add steps and preview the action. On smaller screens the sequence and toolkit appear below the court.
- Use **Hide sidebar** on desktop to collapse the navigation and give the court more room.
- Choose **Studio**, **Forest**, **Ocean**, or **Sunset** in the Theme menu. Studio is the default; themes change the surrounding accents while the court stays white. This browser preference also applies to the team viewer; it is not part of a play or shared link.
- Drag players and the ball with **Select**. Drop the ball onto a player to attach it; dragging the ball away detaches it. Attached balls follow that player within the step. Switch on defense to position defenders. The half/full switch changes the court for the entire play. Check **Add sideline / baseline space** to place players, the ball, and markings outside the court. Turning it off moves outside positions back onto the court in every step.
- Under **On the court**, choose an offense or defense player to change their marking text (up to 100 characters) or add/remove a JPEG, PNG, or WebP photo (up to 10 MB and 32 megapixels). Photos are center-cropped and resized in the browser. Labels and photos apply across the play's steps and are included when the play is saved or exported.
- Choose Cut, Pass, Dribble, Screen, or Shot and click a start and end point. Starting on a player attaches the marking's start to that player. Passes can also snap their end to a player; both ends follow their players. With **Select**, click a marking, choose **Angled line** or **Curved line**, and drag the middle handle to shape it. Drag its endpoint handles to edit it, or drag an attached endpoint away to detach it. Use **Delete** or **Delete selected marking** to remove one marking, or **Clear step markings** to remove them all. Escape cancels an unfinished marking or selection. Markings belong to the selected step and describe its outgoing action.
- Add a step to copy the current positions without markings. Players attached to Cut, Dribble, or Screen markings move to the marking's endpoint in the new step; an attached ball follows its player. During playback they follow the marking's bend when its endpoint matches the player's position in the next step; otherwise they move directly to that position. If a player has several movement markings, the last one is used. If the current step has a pass snapped to players at both ends, the ball moves to the receiver; if there are several, the last such pass is used. **Duplicate** instead copies the step exactly, including its ball position and markings. The duration on a step controls its transition **to the next step**. Select a step to scrub, then play, pause, stop, or move between steps.
- Adding or editing a Cut attached to a player updates that player's position in the existing next step to the cut's endpoint, along with any ball or markings attached to that player in that step. An edited cut takes precedence over that player's other movement markings. Later steps are not changed; check them if the play needs to continue from the new position.
- Use **Undo** or Ctrl+Z (Cmd+Z on Mac) to undo play edits. While editing text, the shortcut uses the browser's normal text undo. Undo history is cleared when another play is opened.
- **Save play** creates or overwrites the play with the same ID in this browser. Open **My play library** to load, rename, delete, export, import, or copy JSON. Imported and team plays receive a new ID so saving them does not overwrite the source. Local storage can be cleared by the browser; export important plays as backups.

## Publish on GitHub Pages

1. Put these files at the root of a GitHub repository and push them to your publishing branch.
2. In the repository's **Settings → Pages**, select **Deploy from a branch**, choose the branch and `/ (root)`, and save. Open the published Pages URL after deployment.
3. Add play JSON files to `plays/` and an entry for each file to `plays/manifest.json`. Commit and push both. The Team playbook loads the deployed manifest and files relative to the site, including on project Pages URLs.
4. To share the current play, choose **My play library → Copy JSON for GitHub** (or export JSON), create a file in `plays/`, and add an entry like:

   ```json
   {
     "file": "my-play.json",
     "title": "My Play",
     "tags": ["offense", "inbound"],
     "description": "An optional coaching note."
   }
   ```

   Add this object to the `plays` array in `manifest.json`. Filenames must be simple `.json` filenames in the same folder.

The Team playbook also accepts a public GitHub owner, repository, and branch to fetch files directly from `raw.githubusercontent.com`. On `owner.github.io`, the owner and project repository are inferred from the URL; on a custom domain or locally, enter them manually. GitHub Pages URLs do **not** reveal the publishing branch, so the branch field defaults to `main` and must be changed when necessary. The deployed-playbook button reads the actual published files and does not require the branch. Private repository files are not accessible without authentication.

## Share a team view

1. Make a folder in the published site for the team, for example `teams/tigers/`. Put the team's play JSON files and a `manifest.json` in that folder, using the same format as `plays/manifest.json`. Each manifest filename refers to a JSON file in that same folder. You can use the existing `plays` folder to try it out.
2. Commit and publish the folder on GitHub Pages, then open the **published** designer and select **Share team view**.
3. Enter the team name and folder path relative to the site root (for example `teams/tigers`), then create and copy the link. The app checks that the folder's manifest is available before creating the link. A link made on localhost is only a local preview; create a new link on the published site for your players.
4. Send that link to your players. They can choose a play, use the play/pause button above the court while watching, and use its arrows to animate one step forward or backward. Playback speed applies to both. The sequence below the court also lets players jump directly to a step. The viewer has no editing or saving controls.

The link contains the team name and folder path, so no account or separate team configuration is required. Updating the published manifest or play files updates what the viewer loads. GitHub Pages is public: a team link is **not** a password or access control, and anyone who has the link can view the files, including any embedded player photos. A viewer cannot see plays that exist only in the coach's local browser library; export and publish those first.

## Play format

Plays are readable JSON with `version`, `id`, `name`, `category`, `description`, `courtType` (`half` or `full`), `showDefense`, optional `showOutOfBounds`, `players`, and `steps`. Each player has a unique `id`, `label`, and `team` (`offense` or `defense`), plus an optional `photo` containing an embedded image data URL. Each step has a `duration` in seconds, a `positions` object keyed by player ID, a `ball` point, and an `annotations` array. Points use normalized `{ "x": 0.5, "y": 0.5 }` coordinates from the top-left of the selected court: each axis is 0–1 on the court, or -0.14–1.14 when `showOutOfBounds` is true. An annotation has a `type` (`cut`, `pass`, `dribble`, `screen`, or `shot`), `from` and `to` points, and an optional `via` bend point. An optional `shape` of `curve` makes the line pass smoothly through `via`; omitted or `angle` uses the existing angular bend. An optional annotation `fromPlayerId` attaches its start to a player; `toPlayerId` attaches a pass's end to its receiver. An optional step `ballPlayerId` attaches the ball to a player. These refer to player IDs in the play. Existing plays without these fields remain valid. See the included samples for complete examples.
