# Vision

Fathom is a Mac app I open from the Dock. I drop my course files into a class, ask a question, and get an answer that points to the exact page or slide it came from, or an honest "that's not in your materials." Everything lives on my Mac and runs on my own Claude login.

The owner is building it to learn what it takes to build a real application from start to finish, and to finish one. It does not have to earn its place as a study tool. So the goal is a small app that is complete and well made, not an app that keeps growing.

The app is finished when every line below is true on the owner's Mac, with his own course files.

1. **It opens like any Mac app.** No Terminal is needed to start it or to use it.
2. **I can make a class and drag files into it.** PDF and PowerPoint files, and I can see them being imported.
3. **I ask in a chat window.** The answer appears with numbered citations.
4. **Clicking a citation shows the source.** The page or slide it came from, with the passage marked. A picture of the page or slide sits beside its text, and the passage is marked in the text. On a PDF page it is also marked on the picture. A slide's picture has no mark, because a slide is always one whole passage.
5. **It says so when the answer isn't in my files.** It does not guess.
6. **Past conversations are saved per class.** I can come back to them later, and a follow-up question remembers the ones before it: after "What is base flow?", "How is it measured?" is understood.
7. **Search finds passages by meaning.** Not only by matching words, and it uses a free model that runs on the Mac.
8. **One command builds the app from the repo.**

*The principles say what any change must fit. The three lists under them are rulings on particular ideas, each with the reason it sits where it does. An entry leaves its list when it is built, or when it becomes a principle here.*

## Principles

- **Trust is the product.** An answer is either cited to the source or it is a plain refusal; the app never fills a gap with a guess.
- **Finish rather than add.** When there is a choice between adding something and finishing, finish. When all eight lines are true, the app is finished, and after that only fixes.
- **Work moves a line forward or keeps what exists working.** Work that moves one of the eight lines forward is in scope, and its ticket says which line. Bugs, safety updates, tests and upkeep are in scope too. Anything else needs the owner's say-so before it becomes a ticket, including anything under Out, however small.
- **Every change has its own ticket, one reviewed pull request and a green merge check.** This is the quality bar set in #216, and it stays.

## Later

- **Guide me, a hint-first tutor in each class.** It gives a hint first, each hint cited to its page, and the full cited answer once I ask for it. It knows only the files in its class. Later, because it is a new mode of answering and needs its own testing against the grounder.
- **Review.** Questions made from my own pages, each cited to its page, asked again just before I would forget them. Later, because it is new study behaviour, not part of the eight lines; quizzes are allowed only in this form.
- **Worked examples.** Step-by-step solutions taken from my course's own files, every step cited to its page. Practice problems that Claude makes up are allowed too, but each is labelled as made up and never presented as course material. Later, because it adds a new kind of answer.
- **A small course map.** The files in a class in order, their topics, and the links my files make between them. Later, because it is a view of what is already imported, not a new source of answers.

## Out

- **Sign-in or accounts.** Out, not later, so that the eight lines can be reached and the work can stop.
- **Hosting, sharing, or more than one user.** Out, not later, so that the eight lines can be reached and the work can stop.
- **A phone version.** Out, not later, so that the eight lines can be reached and the work can stop.
- **Flashcards or study guides.** Out, not later, so that the eight lines can be reached and the work can stop.
- **Answers from any model other than Claude.** The free stand-in that tests use, and the local search model in line 7, are not answer providers and stay.

## Undecided
