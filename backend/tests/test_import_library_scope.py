from types import SimpleNamespace

import pytest

from conftest import DummyModel


@pytest.mark.parametrize("service_name,method", [
    ("website_service", "get_website_by_url"),
    ("github_repo_service", "get_github_repo_by_url"),
])
def test_url_lookup_scopes_duplicates_to_library(mocker, service_name, method):
    from services import github_repo_service, website_service

    service = {"website_service": website_service, "github_repo_service": github_repo_service}[service_name]
    query = mocker.Mock()
    query.select.return_value = query
    query.eq.return_value = query
    query.execute.return_value = SimpleNamespace(data=[])
    mocker.patch.object(service, "get_client").return_value.table.return_value = query

    assert getattr(service, method)("https://example.org/item", library_id="lib_target") is None
    assert query.eq.call_args_list == [mocker.call("url", "https://example.org/item"), mocker.call("library_id", "lib_target")]


@pytest.mark.parametrize("endpoint,service_name,method,url,canonical", [
    ("websites", "website_service", "get_website_by_url", "https://example.org", "https://example.org"),
    ("github-repos", "github_repo_service", "get_github_repo_by_url", "https://github.com/owner/repo/tree/main", "https://github.com/owner/repo"),
])
def test_import_duplicate_check_passes_destination_library(client, mocker, endpoint, service_name, method, url, canonical):
    lookup = mocker.patch(f"services.{service_name}.{method}", return_value=DummyModel({"id": "existing", "title": "Existing item", "status": "read"}))

    response = client.post(f"/api/{endpoint}/import", json={"url": url, "library_id": "lib_target"})

    lookup.assert_called_once_with(canonical, library_id="lib_target")
    assert response.status_code == 200
    assert response.json()["already_exists"] is True
    assert response.json()["status"] == "read"
