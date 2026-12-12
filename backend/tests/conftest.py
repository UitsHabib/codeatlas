import os

os.environ["CA_DATABASE_URL"] = "sqlite+pysqlite://"

import pytest  # noqa: E402

from app import db, models  # noqa: E402,F401


@pytest.fixture(autouse=True)
def schema():
    db.Base.metadata.create_all(db.engine)
    yield
    db.Base.metadata.drop_all(db.engine)
