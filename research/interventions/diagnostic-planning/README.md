# Which diagnostic probe should run next?

In the [earlier diagnosis trial](../diagnosis-reset/README.md) both models chose a distinguishing test on all eight control tasks. Each task had two remaining causes and one correct choice. With several useful tests, the order can change the cost of a diagnosis even when every diagnosis is correct.

[Cost-sensitive decision trees](https://papers.nips.cc/paper/2007/file/74db120f0a8e5646ef5a30154e9f6deb-Paper.pdf) motivate comparing a single informative split with planning over the remaining choices. In the proposed intervention an agent supplies alternative explanations, predicted results and probe costs. A planner recommends the next test and updates the remaining explanations after each observation. A test with a less balanced split can still be worthwhile if it is cheap. An omitted cause could also make the planner confidently wrong.

The [offline plan](trials/known-causes/plan.json) compares five policies on the same executable fixtures. The study supplies the predictions. A live test would have to include the cost of constructing and checking them.
