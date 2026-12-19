# Vision

Fathom is a Mac app I open from the Dock. I drop my course files into a class, ask a question, and get an answer that points to the exact page or slide it came from, or an honest "that's not in your materials." Everything lives on my Mac and runs on my own Claude login.

The owner is building it to learn what it takes to build a real application from start to finish, and to finish one. It does not have to earn its place as a study tool. So the goal is first a small app that is complete and well made; after that, it grows only one ruled feature at a time.

The app is finished when every line below is true on the owner's Mac, with his own course files.

1. **It opens like any Mac app.** No Terminal is needed to start it or to use it.
2. **I can make a class and drag files into it.** PDF and PowerPoint files, and I can see them being imported.
3. **I ask in a chat window.** The answer appears with numbered citations.
4. **Clicking a citation shows the source.** The page or slide it came from, with the passage marked. A picture of the page or slide sits beside its text, and the passage is marked in the text. On a PDF page it is also marked on the picture. A slide's picture has no mark, because a slide's own text is always one whole passage. Its speaker notes, which the picture does not show, are a passage of their own and are labelled as speaker notes.
5. **It says so when the answer isn't in my files.** It does not guess.
6. **Past conversations are saved per class.** I can come back to them later, and a follow-up question remembers the ones before it: after "What is base flow?", "How is it measured?" is understood.
7. **Search finds passages by meaning.** Not only by matching words, and it uses a free model that runs on the Mac.
8. **One command builds the app from the repo.**

*The principles say what any change must fit. The three lists under them are rulings on particular ideas, each with the reason it sits where it does. An entry leaves its list when it is built, or when it becomes a principle here.*

## Principles

- **Trust is the product.** An answer is cited to the source or it is a plain refusal, and the app never fills a gap with a guess. When my files cover only part of a question, the answer cites that part and names what is missing. An answer whose citations cannot be checked is not shown. A practice problem Claude makes up is the one exception: it is labelled as made up, cites nothing and is kept apart from what my files say.
- **Finish before adding.** When there is a choice between adding something and finishing, finish. No new feature starts until all eight lines are proven on the owner's Mac, with the owner's own course files; after that, a feature starts only once the owner rules it in under Later.
- **Work moves a line forward or keeps what exists working.** Work that moves one of the eight lines forward is in scope, and its ticket says which line. Bugs, safety updates, tests and upkeep are in scope too. Anything else needs the owner's say-so before it becomes a ticket, including anything under Out, however small.
- **Every change has its own ticket, one reviewed pull request and a green merge check.** This is the quality bar set in #216, and it stays.

## Later

## Out

- **Sign-in or accounts.** Out, not later, so that the eight lines can be reached and the work can stop.
- **Hosting, sharing, or more than one user.** Out, not later, so that the eight lines can be reached and the work can stop.
- **A phone version.** Out, not later, so that the eight lines can be reached and the work can stop.
- **Flashcards or study guides.** Out, not later, so that the eight lines can be reached and the work can stop.
- **Quizzes in any form other than Review.** Out, not later: Review, with questions made from my own pages and each cited to its page, is the only quiz the app has. Checking my own answer to a worked example or practice problem is part of that example, not a quiz.
- **Answers from any model other than Claude.** The free stand-in that tests use, and the local search model in line 7, are not answer providers and stay.

## Undecided
