import os
import unittest
from unittest.mock import patch

from build_data import sheet


class PrivateSheetTests(unittest.TestCase):
    def test_sheet_requires_service_account_secret(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(
                RuntimeError, 'GOOGLE_SERVICE_ACCOUNT_JSON'
            ):
                sheet('1179655649', ['Название школы'])
