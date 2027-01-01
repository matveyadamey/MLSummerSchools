"""Read and update private Google Sheets tabs with service accounts."""
from __future__ import annotations

import json
import os
import re
from functools import lru_cache
from urllib.parse import quote

import requests

SHEET_ID = '1yVMcDJEkDsE3RGo-yT6Ln5YNHpQCh3q2qn6JwCNEQ6Y'
SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets'
READ_SCOPES = ['https://www.googleapis.com/auth/spreadsheets.readonly']
WRITE_SCOPES = ['https://www.googleapis.com/auth/spreadsheets']


@lru_cache(maxsize=2)
def _credentials(env_name: str, raw: str, scopes: tuple[str, ...]):
    try:
        info = json.loads(raw)
    except json.JSONDecodeError:
        raise RuntimeError(f'{env_name}: нужен полный JSON сервисного аккаунта, а не путь к файлу.') from None
    if not isinstance(info, dict) or info.get('type') != 'service_account':
        raise RuntimeError(f'{env_name}: ожидается ключ Google типа service_account.')
    from google.auth.exceptions import MalformedError
    from google.oauth2.service_account import Credentials

    try:
        return Credentials.from_service_account_info(info, scopes=scopes)
    except (MalformedError, ValueError, TypeError, KeyError):
        raise RuntimeError(f'{env_name}: проверьте целостность JSON и приватного ключа.') from None


def _token(env_name: str, scopes: list[str]) -> str:
    raw = os.environ.get(env_name)
    if not raw:
        raise RuntimeError(f'Для доступа к таблице нужен {env_name}.')
    credentials = _credentials(env_name, raw, tuple(scopes))
    if credentials.valid:
        return credentials.token

    from google.auth.exceptions import GoogleAuthError, TransportError
    from google.auth.transport.requests import Request

    # Retry only token transport failures, never the Sheets mutation.
    try:
        try:
            credentials.refresh(Request())
        except TransportError:
            credentials.refresh(Request())
    except GoogleAuthError:
        raise RuntimeError(f'Не удалось получить токен Google. Проверьте сеть и срок действия ключа {env_name}.') from None
    return credentials.token


def _sheet_info(gid: str, token: str) -> dict:
    response = requests.get(
        f'{SHEETS_API}/{SHEET_ID}',
        headers={'Authorization': f'Bearer {token}'},
        params={
            'fields': (
                'sheets(properties(sheetId,title,gridProperties('
                'rowCount,columnCount)))'
            )
        },
        timeout=30,
    )
    response.raise_for_status()
    for item in response.json().get('sheets', []):
        properties = item.get('properties', {})
        if str(properties.get('sheetId')) == str(gid):
            return properties
    raise ValueError(f'Не найдена вкладка с gid={gid}')


def values(gid: str) -> list[list[str]]:
    token = _token('GOOGLE_SERVICE_ACCOUNT_JSON', READ_SCOPES)
    title = _sheet_info(gid, token)['title']
    response = requests.get(
        f'{SHEETS_API}/{SHEET_ID}/values/{quote(title, safe="")}',
        headers={'Authorization': f'Bearer {token}'},
        params={
            'majorDimension': 'ROWS',
            'valueRenderOption': 'FORMATTED_VALUE',
        },
        timeout=30,
    )
    response.raise_for_status()
    return response.json().get('values', [])


def _ensure_grid(gid: str, token: str, cell: str, height: int, width: int) -> dict:
    match = re.fullmatch(r'([A-Z]+)(\d+)', cell.upper())
    if not match:
        raise ValueError(f'Некорректный адрес ячейки: {cell}')
    column = 0
    for letter in match[1]:
        column = column * 26 + ord(letter) - 64
    properties = _sheet_info(gid, token)
    grid = properties['gridProperties']
    extra_rows = int(match[2]) + height - 1 - grid['rowCount']
    extra_columns = column + width - 1 - grid['columnCount']
    changes = [{'appendDimension': {'sheetId': int(gid), 'dimension': dimension, 'length': length}}
               for dimension, length in (('ROWS', extra_rows), ('COLUMNS', extra_columns)) if length > 0]
    if not changes:
        return properties
    response = requests.post(
        f'{SHEETS_API}/{SHEET_ID}:batchUpdate',
        headers={
            'Authorization': f'Bearer {token}',
            'Content-Type': 'application/json',
        },
        json={'requests': changes},
        timeout=30,
    )
    response.raise_for_status()
    return properties


def update_values(gid: str, start_cell: str, rows: list[list[str | None]]) -> None:
    """Write one range atomically. Sheets skips null cells; '' clears a cell."""
    if not rows:
        return
    token = _token('GOOGLE_SHEETS_EDITOR_JSON', WRITE_SCOPES)
    properties = _ensure_grid(gid, token, start_cell, len(rows), max(map(len, rows)))
    title = properties['title']
    range_name = quote(f"'{title}'!{start_cell}", safe='')
    response = requests.put(
        f'{SHEETS_API}/{SHEET_ID}/values/{range_name}',
        headers={
            'Authorization': f'Bearer {token}',
            'Content-Type': 'application/json',
        },
        params={
            'valueInputOption': 'USER_ENTERED',
            'includeValuesInResponse': 'false',
        },
        json={
            'range': f"'{title}'!{start_cell}",
            'majorDimension': 'ROWS',
            'values': rows,
        },
        timeout=30,
    )
    response.raise_for_status()
