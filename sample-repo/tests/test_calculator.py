"""Unit tests for sample calculator."""

import pytest

from app.calculator import add, calculate_discount


def test_add():
    assert add(2, 3) == 5


def test_calculate_discount():
    # 20% off 100.0 should be 80.0
    assert calculate_discount(100.0, 20) == 80.0


def test_calculate_discount_zero():
    assert calculate_discount(50.0, 0) == 50.0


def test_calculate_discount_invalid():
    with pytest.raises(ValueError):
        calculate_discount(-10.0, 10)
