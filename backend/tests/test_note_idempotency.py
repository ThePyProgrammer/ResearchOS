from unittest.mock import Mock
from uuid import uuid4

import pytest
from fastapi import HTTPException

from models.note import Note, NoteCreate
from services import note_service


@pytest.mark.parametrize('scope', ['paper_id', 'website_id', 'github_repo_id'])
def test_note_retry_returns_existing_note_without_replacing_edits(monkeypatch, scope):
    key = uuid4()
    db = Mock()
    monkeypatch.setattr(note_service, 'get_client', lambda: db)
    existing = Note(id=f'note_{key.hex}', name='Edited note', content='<p>Edited</p>',
                    created_at='now', updated_at='now', **{scope: 'item'})
    get_note = Mock(return_value=existing)
    monkeypatch.setattr(note_service, 'get_note', get_note)
    data = NoteCreate(name='Capture note', content='<p>Original</p>', clientRequestId=key)

    for _ in range(2):
        assert note_service.create_note(data, **{scope: 'item'}) == existing

    query = db.table.return_value
    query.insert.assert_not_called()
    assert query.upsert.call_count == 2
    row = query.upsert.call_args.args[0]
    assert row['id'] == existing.id
    assert query.upsert.call_args.kwargs == {'on_conflict': 'id', 'ignore_duplicates': True}
    assert all(call.args == (existing.id,) for call in get_note.call_args_list)


def test_note_request_cannot_return_note_from_another_item(monkeypatch):
    key = uuid4()
    db = Mock()
    monkeypatch.setattr(note_service, 'get_client', lambda: db)
    monkeypatch.setattr(note_service, 'get_note', lambda _: Note(
        id=f'note_{key.hex}', name='Capture note', paper_id='other', created_at='now', updated_at='now',
    ))
    with pytest.raises(HTTPException) as error:
        note_service.create_note(NoteCreate(name='Capture note', clientRequestId=key), paper_id='item')
    assert error.value.status_code == 409
