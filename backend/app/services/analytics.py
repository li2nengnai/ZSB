from collections import defaultdict

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AttemptLog, KnowledgeNode, Question
from app.schemas.policy import KnowledgeNodeTreeOut
from app.services.fsrs import USER


def mastery(count, score, maximum) -> float | None:
    return float(score / maximum) if count and maximum else None


async def attempt_totals(db: AsyncSession, by, subject_id: int | None = None):
    query = select(
        by, func.count(), func.sum(AttemptLog.score_obtained), func.sum(AttemptLog.max_score),
    ).join(Question, Question.id == AttemptLog.question_id).where(
        AttemptLog.user_id == USER, AttemptLog.mode != "memorize",
        AttemptLog.grading_status.in_(("correct", "partial", "wrong")),
    ).group_by(by)
    if subject_id is not None:
        query = query.where(Question.subject_id == subject_id)
    return {key: (count, score, total) for key, count, score, total in (await db.execute(query)).all()}


async def subject_tree(db: AsyncSession, subject_id: int) -> list[KnowledgeNodeTreeOut]:
    nodes = (await db.scalars(select(KnowledgeNode).where(KnowledgeNode.subject_id == subject_id)
                             .order_by(KnowledgeNode.sort_order, KnowledgeNode.id))).all()
    children = defaultdict(list)
    for node in nodes:
        children[node.parent_id].append(node)
    totals = await attempt_totals(db, Question.node_id, subject_id)

    def build(node):
        count, score, maximum = totals.get(node.id, (0, 0, 0))
        subtrees = []
        for child in children[node.id]:
            tree, (child_count, child_score, child_max) = build(child)
            count += child_count
            score += child_score
            maximum += child_max
            subtrees.append(tree)
        tree = KnowledgeNodeTreeOut.model_validate(node).model_copy(update={
            "attempt_count": count, "mastery_rate": mastery(count, score, maximum),
            "status": "ok" if count else "no_data", "children": subtrees,
        })
        return tree, (count, score, maximum)

    return [build(root)[0] for root in children[None]]
